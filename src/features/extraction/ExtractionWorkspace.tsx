'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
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
import { rankCandidates } from '@/application/ranking';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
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
  resolveChunkedDocumentCapacityBounds,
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
import { AiReviewPanel } from './AiReviewPanel';
import { DiscoverInspector } from './DiscoverInspector';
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
  const [processingLimitsNotice, setProcessingLimitsNotice] = useState<string | null>(null);

  // PR05: Collapsible advanced settings drawer (open by default so existing settings controls stay accessible)
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(true);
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

  const nlpRef = useRef<BrowserLocalNlpEngine | null>(null);
  const matcherRef = useRef<RevisionCachedRegisteredMatcher | null>(null);
  const reconcilerRef = useRef<RevisionReconciliationController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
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
      requestSeqRef.current += 1;
      proposalSeqRef.current += 1;
      setAnalyzing(false);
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
      unsub();
      abortRef.current?.abort();
      nlpRef.current?.terminate();
    };
  }, [loadSnapshot]);

  useEffect(() => {
    const result = readProcessingLimits();
    setProcessingLimits(result.limits);
    setProcessingLimitsNotice(
      result.status === 'invalid'
        ? 'Saved processing preferences were invalid; authorized defaults are active.'
        : result.status === 'unavailable'
          ? 'Browser preference storage is unavailable; authorized defaults are active for this page.'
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

  const handleSourceTextChange = (nextText: string) => {
    if (nextText === sourceText) return;
    abortRef.current?.abort();
    abortRef.current = null;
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
      setRejectedIds(new Set());
      setSessionResolvedMap(new Map());
      setStatusNotice('Source changed. Previous analysis and review state were cleared; analyze the updated text before acting.');
    }
  };

  const clearActiveRunForPolicyChange = () => {
    abortRef.current?.abort();
    abortRef.current = null;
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
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setPendingEntry(null);
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setAnalysisError(null);
  };

  const handleSaveProcessingLimits = (nextLimits: ProcessingLimits) => {
    setProcessingLimitsNotice(null);
    const saved = writeProcessingLimits(nextLimits);
    clearActiveRunForPolicyChange();
    setProcessingLimits(saved);
    setStatusNotice(null);
    setProcessingLimitsNotice('Processing limits saved for this browser only.');
  };

  const handleGrammarModeChange = (nextMode: CandidateGrammarMode) => {
    if (nextMode === grammarMode) return;
    clearActiveRunForPolicyChange();
    setGrammarMode(nextMode);
    setStatusNotice(
      `Grammar mode switched to ${nextMode}. Previous run cleared; analyze again to compare outputs.`,
    );
  };

  const handleInputFormatChange = (nextFormat: Exclude<DocumentFormat, 'docx'>) => {
    if (nextFormat === inputFormat) return;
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
    packUploadSeqRef.current += 1;
    clearActiveRunForPolicyChange();
    setDictionaryPack(null);
    setUsePackAsHints(false);
    setPackError(null);
    clearSessionDictionaryPack();
    setStatusNotice('Cleared session dictionary pack.');
  };

  const handleUsePackAsHintsChange = (enabled: boolean) => {
    clearActiveRunForPolicyChange();
    setUsePackAsHints(enabled);
  };

  const handleEnableEnglishAdvisoryMorphologyChange = (enabled: boolean) => {
    clearActiveRunForPolicyChange();
    setEnableEnglishAdvisoryMorphology(enabled);
    setStatusNotice(
      enabled
        ? 'Opt-in English advisory morphology (en-morph-v1) enabled. Analyze again to surface regular plurals and sentence-initial capitalizations as possible-new-form.'
        : 'Opt-in English advisory morphology disabled (exact registered matching only).',
    );
  };

  const handleEnableAcademicMarkupExclusionChange = (enabled: boolean) => {
    clearActiveRunForPolicyChange();
    setEnableAcademicMarkupExclusion(enabled);
    setStatusNotice(
      enabled
        ? 'Opt-in academic Markdown exclusion (md-academic-v1) enabled. Analyze again to exclude inline/display math, Pandoc citations, and bounded LaTeX commands.'
        : 'Opt-in academic Markdown exclusion disabled (standard md-conservative-v1).',
    );
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    abortRef.current?.abort();
    abortRef.current = null;
    proposalSeqRef.current += 1;
    setAnalyzing(false);
    setAnalysisError(null);
    setStatusNotice(null);
    setPendingEntry(null);
    setBulkSequence(createInitialBulkApprovalSequenceState());
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setRetentionTitle('');
    setRun(null);
    setBlockCoverage(null);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setSelectedGroupKey(null);
    setSelectedGroupKeys(new Set());
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setSourceText('');

    const loadSeq = ++requestSeqRef.current;
    try {
      const parsedDoc = await readDocument(file, processingLimits, undefined, {
        enableAcademicMarkupExclusion,
        allowChunkedDocumentCapacity: true,
      });
      if (!mountedRef.current || loadSeq !== requestSeqRef.current) return;
      const nextFormat: Exclude<DocumentFormat, 'docx'> =
        parsedDoc.format === 'markdown' ? 'markdown' : 'txt';
      setInputFormat(nextFormat);
      setSourceText(parsedDoc.text);
      setRetentionTitle(file.name.replace(/\.(?:txt|md|markdown)$/i, '') || 'Local source');
      setStatusNotice(
        `Loaded "${file.name}" (${parsedDoc.format}, ${parsedDoc.text.length.toLocaleString('en-US')} UTF-16 chars) into session memory only.`,
      );
    } catch (error) {
      if (!mountedRef.current || loadSeq !== requestSeqRef.current) return;
      setAnalysisError(error instanceof Error ? error.message : 'Unable to read local document file.');
    }
  };

  const handleAnalyze = async () => {
    if (!snapshot || !processingLimitsReady) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;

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

      setRun(result);
      setBlockCoverage(coverage);
      setSessionExtractionRun(result);
      setCurationCart(emptyCart);
      setSessionCurationCart(emptyCart);
      const firstOccId = result.occurrences[0]?.id ?? null;
      setSelectedOccurrenceId(firstOccId);
      setSessionSelectedOccurrenceId(firstOccId);
      setSelectedGroupKey(null);
      setSessionSelectedGroupKey(null);
      setSelectedGroupKeys(new Set());
      setSessionSelectedGroupKeys([]);
      setBulkSequence(createInitialBulkApprovalSequenceState());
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
    requestSeqRef.current += 1;
    setAnalyzing(false);
    setStatusNotice('In-flight analysis cancelled.');
  };

  const handleClearSession = () => {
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

  const topNRecommendationResult = useMemo(() => {
    if (!run || allRunReviewGroups.length === 0) {
      return {
        recommendedGroups: [] as readonly ReviewGroup[],
        recommendedGroupKeys: new Set<string>() as ReadonlySet<string>,
        eligibleCount: 0,
        totalEvaluatedGroups: 0,
      };
    }
    return selectTopNRecommendedReviewGroups(allRunReviewGroups, qualityByGroupKey, topN);
  }, [run, allRunReviewGroups, qualityByGroupKey, topN]);

  const visibleReviewGroups = useMemo(() => {
    const filtered =
      qualityFilter === 'all'
        ? rawVisibleReviewGroups
        : rawVisibleReviewGroups.filter((g) => {
            const assessment = qualityByGroupKey.get(g.key);
            return assessment ? matchesScientificQualityFilter(assessment, qualityFilter) : true;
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
    rawVisibleReviewGroups,
    revealedHiddenGroupKey,
  ]);

  const totalReviewGroupsCount = allRunReviewGroups.length;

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
      if (filter !== 'all' && !visibleOccurrences.some((occ) => occ.id === occurrenceId)) {
        setFilter('all');
      }
      setSelectedOccurrenceId(occurrenceId);
      setRevealOccurrenceSeq((seq) => seq + 1);
    },
    [filter, visibleOccurrences],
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
    retainMeta: RetainedRunMeta | null = null,
    stagedItemIds?: readonly string[],
  ) => {
    if (!snapshot || reconcilerRef.current?.isCommitInFlight()) return;
    if (reconcilerRef.current && !reconcilerRef.current.isFreshnessConfirmed()) {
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
      const proposal = await proposeChange(snapshot, payload);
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
      setPendingEntry({ proposal, retainMeta, ...(stagedItemIds ? { stagedItemIds } : {}) });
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
    if (!run) return;
    setAnalysisError(null);
    const emptyCart = await createEmptyCurationCart(run);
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
      await openProposal(built.payload, built.retainMeta, built.stagedItemIds);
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
  const handleToggleSelectGroup = (groupKey: string) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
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
    return allRunReviewGroups.filter((g) => selectedGroupKeys.has(g.key));
  };

  const proposeDraftBatchNow = async (
    drafts: readonly CurationCartItemDraft[],
    latestSnap: LibrarySnapshot,
    currentRun: ExtractionRun,
  ) => {
    const built = await buildLiveBatchProposalPayload({
      batchDrafts: drafts,
      latestSnapshot: latestSnap,
      currentRun,
      existingRetainedRunLink: retainedRunLink,
    });
    await openProposal(built.payload, built.retainMeta);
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
    setSelectedGroupKeys(new Set());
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
    setRejectedIds((prev) => {
      const next = new Set(prev);
      for (const g of groups) {
        for (const occ of g.occurrences) {
          next.add(occ.id);
        }
      }
      return next;
    });
    setSelectedGroupKeys(new Set());
    setStatusNotice(
      `Rejected ${groups.length} selected review group(s) across all their occurrences in the current session.`,
    );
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
      { documentId, runId: retainedRunId, forRunId: run.id },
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
        requestSeqRef.current += 1;
        if (mountedRef.current) {
          setAnalyzing(false);
        }
      },
      setApplying: (busy) => setApplying(busy),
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

          // PR04 / OP03 / R4: Advance multi-batch sequence safely against latestSnapshot
          const step = advanceBulkApprovalSequenceAfterCommit({
            state: bulkSequence,
            latestSnapshot,
          });
          setBulkSequence(step.nextState);
          if (step.action === 'advance-to-next') {
            await proposeDraftBatchNow(step.nextBatchDrafts, latestSnapshot, reconciledRun);
          } else if (step.action === 'aborted-generation-switch') {
            setAnalysisError(step.reason);
          }
        } catch {
          // If post-commit working-view matching exceeds bounds, fail closed by leaving run at old revision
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
      setFilter(CANDIDATE_FILTER_ORDER[nextIndex]);
      tabButtonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container-wide stack-md">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">LOCAL ENGLISH EXTRACTION &amp; AI-ASSISTED REVIEW</p>
            <h1>Scientific Extraction Workbench</h1>
            <p className="muted small">
              Independent registered-term matching (Aho–Corasick), deterministic candidate
              discovery (Wink NLP + s1-grammar-1), compact review groups, bulk curation, and
              optional AI/semantic assistance. Session-only by default; no text leaves your browser
              without explicit opt-in consent.
            </p>
          </div>
          <div className="row-inline">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="toggle-advanced-settings-btn"
              aria-expanded={showAdvancedSettings}
              onClick={() => setShowAdvancedSettings((v) => !v)}
            >
              {showAdvancedSettings
                ? 'Hide Processing Limits & Grammar Settings'
                : 'Show Processing Limits & Grammar Settings'}
            </button>
            <span className="tag">Session-only default</span>
            <span className="tag tag-amber">Unvalidated ATE (pre-G5)</span>
          </div>
        </div>

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>Local storage unavailable:</strong> {storageError}
          </div>
        )}

        {analysisError && (
          <div className="banner banner-error" role="alert">
            {analysisError}
          </div>
        )}

        {statusNotice && (
          <div className="banner banner-success" role="status">
            {statusNotice}
          </div>
        )}

        {runIsStale && (
          <div className="banner banner-warning" role="alert">
            <strong>Library revision changed:</strong> This extraction run reflects Rev{' '}
            {run?.libraryRevision}, while your library is now at Rev {snapshot?.libraryRevision}.
            Re-analyze locally before proposing new library writes so matched states stay current.
          </div>
        )}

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
              onInputFormatChange={handleInputFormatChange}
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

        {/* Input panel (Unified Design D Discover Setup) */}
        <section className="panel stack-md" aria-labelledby="source-input-heading">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <p className="status-label">DISCOVER · DOCUMENT SETUP (BROWSER-LOCAL)</p>
              <h2 id="source-input-heading">Find scientific terms in a manuscript</h2>
              <p className="muted small" style={{ marginTop: '0.2rem' }}>
                Paste or upload a scientific text. Your document is analyzed in temporary browser
                memory and is not saved unless you explicitly retain it.
              </p>
            </div>
            {(() => {
              const bounds = resolveChunkedDocumentCapacityBounds(processingLimits);
              return (
                <div className="small muted">
                  Bounded limits: {bounds.maxTxtInputBytes.toLocaleString('en-US')} TXT/MD bytes ·{' '}
                  {bounds.maxWholeDocumentUtf16CodeUnits.toLocaleString('en-US')} whole-doc UTF-16 chars ({bounds.maxPerBlockUtf16CodeUnits.toLocaleString('en-US')}/block) ·{' '}
                  {bounds.maxWholeRunCandidateOccurrences.toLocaleString('en-US')} whole-run / {bounds.maxPerBlockCandidateOccurrences.toLocaleString('en-US')} per-block occurrence spans (strict reject, no partial results)
                </div>
              );
            })()}
          </div>

          <div
            className="form-grid"
            data-testid="discover-setup-options"
            style={{
              padding: '0.75rem 0.9rem',
              background: 'var(--d-bg)',
              border: '1px solid var(--d-border)',
              borderRadius: '0.5rem',
            }}
          >
            <div className="field">
              <label htmlFor="discover-language-select">Language</label>
              <select
                id="discover-language-select"
                className="select"
                value={sourceLanguage}
                onChange={(e) => {
                  const nextLang = e.target.value as 'en' | 'tr' | 'mixed';
                  if (nextLang !== sourceLanguage) {
                    clearActiveRunForPolicyChange();
                    setSourceLanguage(nextLang);
                    setStatusNotice(
                      `Source language changed to ${
                        nextLang === 'en' ? 'English' : nextLang === 'tr' ? 'Turkish' : 'Mixed (EN / TR)'
                      }. Previous run cleared; analyze again under the updated language policy.`,
                    );
                  }
                }}
                disabled={applying}
              >
                <option value="en">English</option>
                <option value="tr">Turkish</option>
                <option value="mixed">Mixed (EN / TR)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="discover-field-select">Research field</label>
              <select
                id="discover-field-select"
                className="select"
                value={researchField}
                onChange={(e) => {
                  const nextField = e.target.value;
                  if (nextField !== researchField) {
                    clearActiveRunForPolicyChange();
                    setResearchField(nextField);
                    setStatusNotice(
                      `Research field changed to "${nextField}". Previous run cleared; analyze again under the updated domain policy.`,
                    );
                  }
                }}
                disabled={applying}
              >
                <option value="Periodontology / dentistry">Periodontology / dentistry</option>
                <option value="Biomedical / clinical">Biomedical / clinical</option>
                <option value="General scientific">General scientific</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="discover-scope-select">Document scope</label>
              <select
                id="discover-scope-select"
                data-testid="discover-scope-select"
                className="select"
                value={documentScope}
                onChange={(e) => {
                  const nextScope = e.target.value as DocumentScopePreset;
                  if (nextScope !== documentScope) {
                    clearActiveRunForPolicyChange();
                    setDocumentScope(nextScope);
                    setStatusNotice(
                      `Document scope changed to "${nextScope}". Previous run cleared; analyze again to recompute excluded sections.`,
                    );
                  }
                }}
                disabled={applying}
              >
                <option value="main-text-and-methods">
                  Main text and methods (exclude references, declarations &amp; tables)
                </option>
                <option value="main-text-tables-and-legends">
                  Main text, tables and legends (exclude references &amp; declarations)
                </option>
                <option value="all-eligible-sections">All eligible sections</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="discover-top-n-select">Recommended terms to highlight (Top-N)</label>
              <select
                id="discover-top-n-select"
                data-testid="discover-top-n-select"
                className="select"
                value={String(topN)}
                onChange={(e) => {
                  const val = e.target.value;
                  handleChangeTopN(
                    val === 'all' ? 'all' : (Number(val) as TopNRecommendationLimit),
                  );
                }}
                disabled={applying}
              >
                <option value="50">Top 50 recommended</option>
                <option value="100">Top 100 recommended (default)</option>
                <option value="250">Top 250 recommended</option>
                <option value="500">Top 500 recommended</option>
                <option value="all">All eligible scientific terms</option>
              </select>
              <span className="small muted">
                This is a recommendation count after full scope analysis, not an analysis capacity
                limit.
              </span>
            </div>
          </div>

          {sourceLanguage !== 'en' && (
            <div
              className="banner banner-warning row-between"
              data-testid="discover-turkish-language-notice"
              style={{ flexWrap: 'wrap', gap: '0.6rem' }}
            >
              <div className="small">
                <strong>
                  {sourceLanguage === 'tr' ? 'Turkish' : 'Mixed (EN / TR)'} language policy active:
                </strong>{' '}
                Discovered candidates are tagged using language-aware rules (<code>tr</code> for
                Turkish surfaces). Because Wink POS tagging is English-calibrated, use the dedicated
                Turkish suffix-aware morphology workbench for inflectional stem matching.
              </div>
              <Link className="btn btn-sm" href="/turkish">
                Open Turkish morphology workbench
              </Link>
            </div>
          )}

          <div className="field">
            <label htmlFor="source-text-area">English scientific source text</label>
            <textarea
              id="source-text-area"
              className="textarea"
              value={sourceText}
              onChange={(event) => handleSourceTextChange(event.target.value)}
              disabled={applying}
              placeholder="Paste synthetic English scientific text or Markdown (e.g., Periodontal ligament-derived stem cells express TNF-α and Na+/K+-ATPase.)"
            />
          </div>

          <div className="toolbar" style={{ marginBottom: 0 }}>
            <div className="field">
              <label htmlFor="txt-file-input">Or load local UTF-8 .txt or .md file</label>
              <input
                id="txt-file-input"
                type="file"
                accept=".txt,.md,.markdown,text/plain,text/markdown"
                className="input"
                disabled={applying}
                onChange={(event) => void handleFileChange(event)}
              />
            </div>

            <div className="row-inline">
              <button
                type="button"
                className="btn btn-primary"
                disabled={analyzing || loadingLibrary || !processingLimitsReady || !snapshot || sourceText.trim().length === 0}
                onClick={() => void handleAnalyze()}
              >
                {analyzing ? 'Analyzing locally…' : 'Analyze locally'}
              </button>
              {analyzing && (
                <button type="button" className="btn btn-danger" onClick={handleCancelAnalysis}>
                  Cancel analysis
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={handleClearSession}
                disabled={analyzing && !sourceText}
              >
                Clear session
              </button>
            </div>
          </div>
        </section>

        {/* Results full-width 3-pane scientific workspace */}
        {run && snapshot && (
          <>
            {/* OP03: Temporary Document Session Strip */}
            <div className="d-session-strip" data-testid="discover-session-strip">
              <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                <strong>
                  Document: Temporary manuscript session
                </strong>
                <span className="tag">
                  {sourceLanguage === 'en'
                    ? 'English'
                    : sourceLanguage === 'tr'
                      ? 'Turkish'
                      : 'Mixed (EN / TR)'}
                </span>
                <span className="tag">{researchField}</span>
                <span className="tag">
                  Scope:{' '}
                  {documentScope === 'main-text-and-methods'
                    ? 'Main text & methods'
                    : documentScope === 'main-text-tables-and-legends'
                      ? 'Main text, tables & legends'
                      : 'All eligible sections'}
                </span>
                {excludedSectionLabels.length > 0 && (
                  <span className="tag tag-amber" data-testid="excluded-sections-tag">
                    Excluded sections ({excludedSectionLabels.length}):{' '}
                    {excludedSectionLabels.join(', ')}
                  </span>
                )}
                <span className="tag tag-accent" data-testid="top-n-summary-tag">
                  Top-{topN === 'all' ? 'All' : topN} shortlist:{' '}
                  {topNRecommendationResult.recommendedGroups.length} of{' '}
                  {topNRecommendationResult.eligibleCount} scientific terms (
                  {topNRecommendationResult.totalEvaluatedGroups} total groups analyzed)
                </span>
                {blockCoverage && blockCoverage.totalBlocks > 1 && (
                  <span className="tag" data-testid="block-coverage-tag">
                    Chunked blocks: {blockCoverage.analyzedBlocks}/{blockCoverage.totalBlocks} (
                    {blockCoverage.overlapChars} char overlap)
                  </span>
                )}
              </div>
              <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
                <span className={activeRetainedDocument ? 'tag tag-green' : 'tag tag-amber'}>
                  {activeRetainedDocument ? 'Retained locally' : 'Temporary — source not saved'}
                </span>
                <div className="tabs" role="group" aria-label="Unified Discover view switcher">
                  <button
                    type="button"
                    className="tab-btn"
                    data-testid="discover-layout-research-btn"
                    aria-pressed={primaryLayout === 'research'}
                    onClick={() => handleChangeLayoutMode('research')}
                  >
                    Research
                  </button>
                  <button
                    type="button"
                    className="tab-btn"
                    data-testid="discover-mode-reading-btn"
                    aria-pressed={primaryLayout === 'reading'}
                    onClick={() => handleChangeLayoutMode('reading')}
                  >
                    Reading
                  </button>
                  <button
                    type="button"
                    className="tab-btn"
                    data-testid="discover-layout-ai-btn"
                    aria-pressed={aiAssistanceOpen}
                    onClick={() => handleChangeLayoutMode('ai-assistance')}
                  >
                    AI assistance
                  </button>
                </div>
              </div>
            </div>

            <div className="metrics-strip" style={{ marginBottom: 0 }}>
              <div className="metric-chip">
                <span>Review groups</span>
                <strong data-testid="review-group-total">{totalReviewGroupsCount}</strong>
              </div>
              <div className="metric-chip">
                <span>Occurrences</span>
                <strong data-testid="occurrence-total">{counts.total}</strong>
              </div>
              <div className="metric-chip">
                <span>Unique concepts matched</span>
                <strong>{counts.uniqueConcepts}</strong>
              </div>
              <div className="metric-chip">
                <span>Unique expressions matched</span>
                <strong>{counts.uniqueExpressions}</strong>
              </div>
              <div className="metric-chip">
                <span>Known forms</span>
                <strong>{counts.known}</strong>
              </div>
              <div className="metric-chip">
                <span>New candidates</span>
                <strong>{counts.newCand}</strong>
              </div>
              <div className="metric-chip">
                <span>Ambiguous / possible</span>
                <strong>{counts.ambiguous}</strong>
              </div>
              {queuedBatchDrafts.length > 0 && (
                <div className="metric-chip">
                  <span>Queued bulk batches</span>
                  <strong data-testid="queued-bulk-batches-count">{queuedBatchDrafts.length}</strong>
                </div>
              )}
            </div>

            {/* PR10 & PR11 Controls Bar */}
            <div className="collapsible-drawer stack-sm" data-testid="scientific-quality-and-embedding-bar">
              <div className="collapsible-drawer-header">
                <div className="row-inline" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
                  <label htmlFor="scientific-quality-filter-select" className="small">
                    <strong>Scientific candidate filter (PR10):</strong>
                  </label>
                  <select
                    id="scientific-quality-filter-select"
                    className="select"
                    data-testid="scientific-quality-filter-select"
                    style={{ width: 'auto', padding: '0.28rem 0.55rem', fontSize: '0.8rem' }}
                    value={qualityFilter}
                    onChange={(e) =>
                      setQualityFilter(e.target.value as ScientificQualityFilterMode)
                    }
                  >
                    <option value="all">All extracted candidates (unfiltered)</option>
                    <option value="hide-low-priority-noise">
                      Hide low-priority generic prose noise
                    </option>
                    <option value="scientific-and-symbols-only">
                      Scientific terms &amp; symbols/formulas only
                    </option>
                    <option value="academic-phrases-only">
                      Academic phrase candidates only
                    </option>
                    <option value="low-priority-noise-only">
                      Inspect low-priority generic noise only
                    </option>
                  </select>

                  <label className="checkbox-row small">
                    <input
                      type="checkbox"
                      data-testid="prioritize-scientific-quality-checkbox"
                      checked={prioritizeScientificQuality}
                      onChange={(e) => setPrioritizeScientificQuality(e.target.checked)}
                    />
                    <span>Prioritize scientific specificity &amp; technical symbols</span>
                  </label>
                </div>

                <div
                  className="row-inline"
                  style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}
                >
                  <span className="small muted" data-testid="discover-semantic-status">
                    {semanticIdx
                      ? `Local retrieval: Lexicon ${semanticIdx.state.collections.lexiconConcepts.indexed}/${semanticIdx.state.collections.lexiconConcepts.eligible} concepts · Discover (RAM) ${semanticIdx.state.collections.discoverGroups.indexed}/${allRunReviewGroups.length} groups`
                      : 'Exact & deterministic lexical retrieval active locally (paid remote embeddings retired).'}
                  </span>
                  {semanticIdx && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="discover-index-run-btn"
                      disabled={!localRuntimeReady || allRunReviewGroups.length === 0}
                      onClick={() =>
                        void semanticIdx.indexDiscoverGroups(allRunReviewGroups, {
                          sessionRunId: run.id,
                          sessionEpoch: Math.max(
                            documentContext.source?.epoch ?? 0,
                            documentContext.discoverSession.epoch,
                          ),
                          sessionDocumentId:
                            documentContext.source?.documentId ?? run.id,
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
                        })
                      }
                      title={
                        localRuntimeReady
                          ? 'Index all eligible candidate groups from this Discover run into RAM only (never persisted)'
                          : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
                      }
                    >
                      Index active run locally (RAM only)
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="discover-three-pane-grid">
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

              <section className="panel stack-md" aria-labelledby="candidate-review-heading">
                <div className="panel-header" style={{ marginBottom: 0 }}>
                  <div>
                    <p className="status-label">
                      {primaryLayout === 'reading'
                        ? 'READING MODE · SYNCHRONIZED SHORTLIST'
                        : 'CANDIDATE & AI REVIEW WORKSPACE'}
                    </p>
                    <h2 id="candidate-review-heading">
                      {groupedView
                        ? 'Compact review groups'
                        : 'Discovered & matched occurrences'}
                    </h2>
                  </div>
                  <div className="row-inline">
                    <div className="tabs" role="group" aria-label="Discover center workspace mode">
                      <button
                        type="button"
                        className="tab-btn"
                        data-testid="discover-mode-candidates-btn"
                        aria-pressed={!aiAssistanceOpen}
                        onClick={() => setCenterViewMode('candidates')}
                      >
                        Manual &amp; Bulk Review
                      </button>
                      <button
                        type="button"
                        className="tab-btn"
                        data-testid="discover-mode-ai-review-btn"
                        aria-pressed={aiAssistanceOpen}
                        onClick={() => setCenterViewMode(aiAssistanceOpen ? 'candidates' : 'ai-review')}
                      >
                        AI Review (PR06–PR09)
                      </button>
                    </div>
                    <span className="tag tag-mono">{run.algorithmVersion}</span>
                  </div>
                </div>

                {run.parsedDocument && !runIsStale && (
                  <div className="row-inline">
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() =>
                        documentContext.share(
                          run.parsedDocument!,
                          'source',
                          snapshot,
                          run.algorithmVersion,
                          sourceLanguage === 'tr' ? 'tr' : 'en',
                        )
                      }
                    >
                      Select as source document for Academic Studio
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() =>
                        documentContext.share(
                          run.parsedDocument!,
                          'target',
                          snapshot,
                          run.algorithmVersion,
                          sourceLanguage === 'tr' ? 'tr' : 'en',
                        )
                      }
                    >
                      Select as target document for Academic Studio
                    </button>
                    <Link className="button button-ghost" href="/turkish">
                      Open Turkish analysis
                    </Link>
                    <Link className="button button-ghost" href="/writing-qa">
                      Open Writing QA &amp; alignment
                    </Link>
                  </div>
                )}

                <div
                  className="collapsible-drawer stack-sm"
                  data-testid="discover-optional-ai-drawer"
                  hidden={!aiAssistanceOpen}
                  style={{ display: aiAssistanceOpen ? undefined : 'none' }}
                >
                  <AiReviewPanel
                    run={run}
                    groups={allRunReviewGroups}
                    visibleGroupsCount={visibleReviewGroups.length}
                    explicitSelectedGroupKeys={selectedGroupKeys}
                    rejectedOccurrenceIds={rejectedIds}
                    sourceLanguage={sourceLanguage}
                    researchField={researchField}
                    snapshot={snapshot}
                    qualityByGroupKey={qualityByGroupKey}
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
                    onRouteToPhrasebank={handleRoutePhrasesToPhrasebank}
                  />
                </div>

                <div className="tabs" role="tablist" aria-label="Candidate state filter">
                  {(
                    [
                      ['all', `All (${run.occurrences.length})`],
                      ['new-candidate', `New candidates (${counts.newCand})`],
                      ['known-form', `Known forms (${counts.known})`],
                      ['ambiguous', 'Ambiguous'],
                      ['possible-new-form', 'Possible new'],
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
                      onClick={() => setFilter(value)}
                      onKeyDown={(event) => handleFilterTabKeyDown(event, index)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {rankingError ? (
                  <div className="banner banner-error stack-sm" role="alert">
                    <div>
                      <strong>Ranking bound exceeded:</strong> {rankingError}
                    </div>
                    <div className="row-inline">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRankMode('source-order')}
                      >
                        Switch to source-order
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRankMode('frequency')}
                      >
                        Switch to frequency
                      </button>
                    </div>
                  </div>
                ) : (
                  <CandidateTable
                    occurrences={visibleOccurrences}
                    snapshot={snapshot}
                    scopeId={run.id}
                    filter={filter}
                    sourceText={run.text}
                    selectedOccurrenceId={selectedOccurrenceId}
                    revealOccurrenceSeq={revealOccurrenceSeq}
                    rejectedIds={rejectedIds}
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

              <div className="discover-inspector-col">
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
              </div>
            </div>

            {/* OP03: Sticky bottom approval bar when items are selected */}
            {selectedGroupKeys.size > 0 && (
              <div className="d-action-bar" data-testid="discover-sticky-approval-bar">
                <div className="row-inline" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
                  <strong>{selectedGroupKeys.size} selected</strong>
                  <span className="small muted">
                    Preview {selectedGroupKeys.size} new term(s) · Lexicon · source not retained
                  </span>
                </div>
                <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleDeselectAllGroups}
                  >
                    Clear selection
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    data-testid="sticky-preview-changes-btn"
                    disabled={runIsStale || applying}
                    onClick={() => void handleBulkCreateSelected()}
                  >
                    Preview changes ({selectedGroupKeys.size})
                  </button>
                </div>
              </div>
            )}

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

            <SourceRetentionOptInPanel
              retentionTitle={retentionTitle}
              retentionConsent={retentionConsent}
              runIsStale={runIsStale}
              onRetentionTitleChange={setRetentionTitle}
              onRetentionConsentChange={setRetentionConsent}
              onProposeRetainSource={() => void handleProposeRetainSource()}
            />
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
          totalBulkBatchesPlanned > 1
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

