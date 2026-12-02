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
  reconcileCurationCartAfterOwnCommit,
  reconcileExtractionRunAfterOwnCommit,
  removeCartItem,
  updateCartItem,
  type CurationCartItemPatch,
  type CurationCartState,
} from '@/application/curation-cart';
import {
  analyzeText,
  selectCandidates,
} from '@/application/extraction';
import {
  applyChange,
  approveChange,
  listLibrary,
  proposeChange,
} from '@/application/library';
import { parseDocumentText, readDocument } from '@/application/document-input';
import { rankCandidates } from '@/application/ranking';
import { projectReviewGroups } from '@/application/review-groups';
import { readDictionaryPackFile } from '@/application/dictionary-pack-file';
import { AppHeader } from '@/components/AppHeader';
import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';
import type { CandidateGrammarMode } from '@/domain/candidate-evidence';
import type { ChangePayload } from '@/domain/changes';
import {
  type DictionaryPack,
} from '@/domain/dictionary-pack';
import type { DocumentFormat } from '@/domain/document-input';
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
import { CandidateTable } from './CandidateTable';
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
  getSessionExtractionRun,
  setSessionCurationCart,
  setSessionExtractionRun,
} from './session-run-store';
import {
  RevisionReconciliationController,
  shouldApplyProposalResult,
  shouldApplySnapshotLoad,
  type PendingProposalEntry,
  type RetainedRunMeta,
} from './concurrency-controller';
import { SourceContext } from './SourceContext';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';

const CANDIDATE_FILTER_ORDER: readonly CandidateFilter[] = [
  'all',
  'new-candidate',
  'known-form',
  'ambiguous',
  'possible-new-form',
];

export function ExtractionWorkspace() {
  const documentContext = useDocumentContext();
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [sourceText, setSourceText] = useState('');
  const [run, setRun] = useState<ExtractionRun | null>(() => getSessionExtractionRun());
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [processingLimits, setProcessingLimits] = useState<ProcessingLimits>(DEFAULT_PROCESSING_LIMITS);
  const [processingLimitsReady, setProcessingLimitsReady] = useState(false);
  const [processingLimitsNotice, setProcessingLimitsNotice] = useState<string | null>(null);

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
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(null);
  const [revealOccurrenceSeq, setRevealOccurrenceSeq] = useState(0);
  const [rejectedIds, setRejectedIds] = useState<Set<string>>(() => new Set());
  const [sessionResolvedMap, setSessionResolvedMap] = useState<Map<string, string>>(
    () => new Map(),
  );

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
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setRetentionTitle('');

    if (run) {
      setRun(null);
      setCurationCart(null);
      setIncludeRetainInCart(false);
      clearSessionExtractionRun();
      setSelectedOccurrenceId(null);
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
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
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
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setRetentionTitle('');
    setRun(null);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setSourceText('');

    const loadSeq = ++requestSeqRef.current;
    try {
      const parsedDoc = await readDocument(file, processingLimits, undefined, {
        enableAcademicMarkupExclusion,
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
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setPendingEntry(null);
    setRetainedRunLink(null);

    try {
      const parsedDoc = parseDocumentText(sourceText, inputFormat, processingLimits, {
        enableAcademicMarkupExclusion,
      });
      const result = await analyzeText(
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

      // Guard against stale async completion
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return;
      }

      const emptyCart = await createEmptyCurationCart(result);
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return;
      }

      setRun(result);
      setSessionExtractionRun(result);
      setCurationCart(emptyCart);
      setSessionCurationCart(emptyCart);
      setSelectedOccurrenceId(result.occurrences[0]?.id ?? null);
      setRejectedIds(new Set());
      setSessionResolvedMap(new Map());
      setRetainedRunLink(null);
      setStatusNotice(
        `Analyzed locally (${result.algorithmVersion}, ${parsedDoc.format}) at library revision ${result.libraryRevision}: ${result.occurrences.length} occurrence spans identified (session-only; not persisted).`,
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
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setRetentionTitle('');
    setRetentionConsent(false);
    setRetainedRunLink(null);
    setAnalysisError(null);
    setStatusNotice('Session source text and unpersisted review state cleared.');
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
      // Corpus statistics are based on the full analysis run; the table applies its display filter.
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

  const visibleReviewGroups = useMemo(() => {
    if (!run || visibleOccurrences.length === 0) return [];
    return projectReviewGroups({
      scopeId: run.id,
      occurrences: visibleOccurrences,
      rankedGroups,
      rankMode,
    });
  }, [run, visibleOccurrences, rankedGroups, rankMode]);

  const totalReviewGroupsCount = useMemo(() => {
    if (!run || run.occurrences.length === 0) return 0;
    if (filter === 'all') return visibleReviewGroups.length;
    return projectReviewGroups({
      scopeId: run.id,
      occurrences: run.occurrences,
      rankedGroups,
      rankMode,
    }).length;
  }, [run, filter, visibleReviewGroups.length, rankedGroups, rankMode]);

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

  const runIsStale = Boolean(run && snapshot && (run.libraryGeneration !== snapshot.libraryGeneration || run.libraryRevision !== snapshot.libraryRevision));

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

  const activeRetainedSourceFor = (occ: Occurrence) => {
    if (!run || !retainedRunLink || retainedRunLink.forRunId !== run.id) return null;
    // Verify the retained document/run still exists in current snapshot
    const docExists = snapshot?.documents.some((d) => d.id === retainedRunLink.documentId);
    const runExists = snapshot?.runs.some((r) => r.id === retainedRunLink.runId);
    if (!docExists || !runExists) return null;
    return {
      documentId: retainedRunLink.documentId,
      runId: retainedRunLink.runId,
      start: occ.start,
      end: occ.end,
    };
  };

  const stagedSurfacesSet = useMemo(() => {
    if (!curationCart) return new Set<string>();
    return new Set(curationCart.items.map((item) => item.surface));
  }, [curationCart]);

  const handleStageCreateConcept = async (occ: Occurrence) => {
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
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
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
          language: { kind: 'language', tag: 'en' },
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

  const handleCreateConceptFromOcc = async (occ: Occurrence) => {
    if (!snapshot) return;
    const now = new Date().toISOString();
    const conceptId = crypto.randomUUID();
    const expressionId = crypto.randomUUID();
    await openProposal({
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops: [
        {
          kind: 'createConcept',
          opId: crypto.randomUUID(),
          concept: createConceptRecord({ id: conceptId, createdAt: now, updatedAt: now }),
          firstExpression: createExpressionRecord({
            id: expressionId,
            conceptId,
            text: occ.surface,
            language: { kind: 'language', tag: 'en' },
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
      ],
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
            language: { kind: 'language', tag: 'en' },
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
    // Also update the session-only run's resolvedConceptId so current-run exports reflect explicit user resolution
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
        setStatusNotice(reason);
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
        } catch {
          // If post-commit working-view matching exceeds bounds, fail closed by leaving run at old revision
        }
      },
      setStatusNotice: (msg) => setStatusNotice(msg),
      setAnalysisError: (msg) => setAnalysisError(msg),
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
      <main className="workspace-container stack-md">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">LOCAL ENGLISH EXTRACTION &amp; REVIEW</p>
            <h1>Scientific Extraction Workbench</h1>
            <p className="muted small">
              Independent registered-term matching (Aho–Corasick) and unknown scientific candidate
              discovery (Wink NLP + deterministic grammar s1-grammar-1). Session-only by default; no
              text leaves your browser.
            </p>
          </div>
          <div className="row-inline">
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

        {/* Input panel */}
        <section className="panel stack-md" aria-labelledby="source-input-heading">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <p className="status-label">SOURCE INPUT (BROWSER-LOCAL)</p>
              <h2 id="source-input-heading">Paste text or load UTF-8 TXT / Markdown</h2>
            </div>
            <div className="small muted">
              Effective limits: {processingLimits.maxTxtInputBytes.toLocaleString('en-US')} TXT/MD bytes ·{' '}
              {processingLimits.maxTextUtf16CodeUnits.toLocaleString('en-US')} UTF-16 chars ·{' '}
              {processingLimits.maxCandidateOccurrences.toLocaleString('en-US')} distinct occurrence spans (strict reject, no truncation)
            </div>
          </div>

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

        {/* Results split view */}
        {run && snapshot && (
          <>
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
            </div>

            <div className="workbench-grid-equal">
              <SourceContext
                text={run.text}
                occurrences={run.occurrences}
                selectedOccurrenceId={selectedOccurrenceId}
                parsedDocument={run.parsedDocument}
                evidenceBySpan={run.evidenceBySpan}
                packSuggestionsBySpan={run.packSuggestionsBySpan}
                onSelectOccurrence={handleSelectOccurrenceFromSource}
              />

              <section className="panel stack-md" aria-labelledby="candidate-review-heading">
                <div className="panel-header" style={{ marginBottom: 0 }}>
                  <div>
                    <p className="status-label">CANDIDATE REVIEW</p>
                    <h2 id="candidate-review-heading">
                      {groupedView ? 'Compact review groups' : 'Discovered & matched occurrences'}
                    </h2>
                  </div>
                  <span className="tag tag-mono">{run.algorithmVersion}</span>
                </div>
                {run.parsedDocument && !runIsStale && (
                  <div className="row-inline">
                    <button type="button" className="button button-secondary" onClick={() => documentContext.share(run.parsedDocument!, 'source', snapshot, run.algorithmVersion, 'en')}>
                      Select as source document for Academic Studio
                    </button>
                    <button type="button" className="button button-secondary" onClick={() => documentContext.share(run.parsedDocument!, 'target', snapshot, run.algorithmVersion, 'en')}>
                      Select as target document for Academic Studio
                    </button>
                    <Link className="button button-ghost" href="/turkish">Open Turkish analysis</Link>
                    <Link className="button button-ghost" href="/writing-qa">Open Writing QA &amp; alignment</Link>
                  </div>
                )}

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
                  />
                )}
              </section>
            </div>

            {/* B1-03: Session Staged Curation Cart */}
            <section
              className="panel stack-md"
              aria-labelledby="staged-curation-cart-heading"
              data-testid="staged-curation-cart-panel"
            >
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <p className="status-label">STAGED CURATION CART (SESSION BATCH REVIEW)</p>
                  <h2 id="staged-curation-cart-heading">
                    Batch candidate curation ({curationCart?.items.length ?? 0} / {MAX_CURATION_CART_OPS} ops)
                  </h2>
                  <p className="muted small">
                    Stage multiple candidate concepts and linked forms across occurrences, optionally
                    include local source retention in the same atomic transaction, and review all
                    operations in a single gateway proposal.
                  </p>
                </div>
                <div className="row-inline">
                  <span className="tag tag-mono" data-testid="cart-rev-badge">
                    Base Rev {curationCart?.baseLibraryRevision ?? run.libraryRevision}
                  </span>
                  {retainedRunLink && retainedRunLink.forRunId === run.id && (
                    <span className="tag tag-indigo" data-testid="active-retained-link-badge">
                      Linked to retained source {retainedRunLink.documentId.slice(0, 8)}
                    </span>
                  )}
                </div>
              </div>

              {(!curationCart || curationCart.items.length === 0) ? (
                <p className="muted small" style={{ margin: 0 }}>
                  No candidates staged yet. Use <strong>Stage concept</strong> or{' '}
                  <strong>Stage link</strong> in the candidate table above to queue multiple operations
                  into a single review batch, or use <strong>Create concept</strong> /{' '}
                  <strong>Link form</strong> for immediate single-item proposals.
                </p>
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table" data-testid="curation-cart-table">
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Surface &amp; Span</th>
                          <th>Language</th>
                          <th>Role</th>
                          <th>Target Concept</th>
                          <th>Remove</th>
                        </tr>
                      </thead>
                      <tbody>
                        {curationCart.items.map((item) => (
                          <tr key={item.itemId} data-testid="curation-cart-row">
                            <td>
                              <span
                                className={
                                  item.kind === 'createConcept' ? 'tag tag-accent' : 'tag tag-indigo'
                                }
                              >
                                {item.kind === 'createConcept' ? 'Create concept' : 'Add expression'}
                              </span>
                            </td>
                            <td>
                              <strong>{item.surface}</strong>
                              <div className="mono muted small">
                                [{item.start}, {item.end})
                              </div>
                            </td>
                            <td>
                              <select
                                aria-label={`Language for staged ${item.surface}`}
                                className="select"
                                style={{ width: 'auto', padding: '0.25rem 0.45rem', fontSize: '0.78rem' }}
                                value={formatLanguageUse(item.language)}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const nextLang: LanguageUse =
                                    val === 'shared'
                                      ? { kind: 'shared' }
                                      : val === 'tr'
                                        ? { kind: 'language', tag: 'tr' }
                                        : { kind: 'language', tag: 'en' };
                                  handleUpdateCartItem(item.itemId, { language: nextLang });
                                }}
                              >
                                <option value="en">en</option>
                                <option value="tr">tr</option>
                                <option value="shared">shared</option>
                              </select>
                            </td>
                            <td>
                              <select
                                aria-label={`Role for staged ${item.surface}`}
                                className="select"
                                style={{ width: 'auto', padding: '0.25rem 0.45rem', fontSize: '0.78rem' }}
                                value={item.role}
                                onChange={(e) =>
                                  handleUpdateCartItem(item.itemId, {
                                    role: e.target.value as ExpressionRole,
                                  })
                                }
                              >
                                <option value="preferred">preferred</option>
                                <option value="alternative">alternative</option>
                                <option value="abbreviation">abbreviation</option>
                                <option value="acronym">acronym</option>
                                <option value="hidden-search-equivalent">
                                  hidden-search-equivalent
                                </option>
                              </select>
                            </td>
                            <td className="mono small">
                              {item.kind === 'createConcept'
                                ? 'New concept'
                                : item.targetConceptId.slice(0, 8)}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-sm"
                                data-testid="remove-cart-item-btn"
                                onClick={() => handleRemoveCartItem(item.itemId)}
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {(!retainedRunLink || retainedRunLink.forRunId !== run.id) && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        data-testid="cart-include-retain-checkbox"
                        checked={includeRetainInCart}
                        onChange={(e) => setIncludeRetainInCart(e.target.checked)}
                        disabled={runIsStale}
                      />
                      <span>
                        Include local source retention (<code>retainDocument</code>) as the first
                        operation in this batch and attach span provenance to all staged items
                        (requires B5 title and consent below).
                      </span>
                    </label>
                  )}

                  <div className="row-inline">
                    <button
                      type="button"
                      className="btn btn-primary"
                      data-testid="propose-staged-cart-btn"
                      disabled={
                        runIsStale ||
                        applying ||
                        curationCart.items.length === 0 ||
                        (includeRetainInCart &&
                          (!retentionConsent || retentionTitle.trim().length === 0))
                      }
                      onClick={() => void handleProposeStagedCart()}
                    >
                      Propose staged batch (
                      {curationCart.items.length + (includeRetainInCart ? 1 : 0)} ops)
                    </button>
                    <button
                      type="button"
                      className="btn"
                      data-testid="clear-staged-cart-btn"
                      disabled={applying}
                      onClick={() => void handleClearCurationCart()}
                    >
                      Clear cart
                    </button>
                  </div>
                </>
              )}
            </section>

            {/* B5: Explicit Source Retention Opt-in */}
            <section className="panel stack-md" aria-labelledby="retention-opt-in-heading">
              <div>
                <p className="status-label">OPTIONAL LOCAL SOURCE RETENTION (B5)</p>
                <h2 id="retention-opt-in-heading">Explicit consent to retain current source text</h2>
                <p className="muted small">
                  By default, source text stays only in session RAM and disappears on reload. Saving
                  a concept does <strong>not</strong> save the source document. Retain a source only
                  if you want durable span provenance and cross-document retained evidence counts.
                </p>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label htmlFor="retention-title-input">Source title for local retention</label>
                  <input
                    id="retention-title-input"
                    type="text"
                    className="input"
                    value={retentionTitle}
                    onChange={(event) => setRetentionTitle(event.target.value)}
                    placeholder="e.g., Synthetic Periodontology Excerpt 1"
                    disabled={runIsStale}
                  />
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={retentionConsent}
                  onChange={(event) => setRetentionConsent(event.target.checked)}
                  disabled={runIsStale}
                />
                <span>
                  I explicitly consent to retain this source text locally in browser IndexedDB for
                  provenance spans. I understand that previously downloaded backup files cannot be
                  revoked if I delete this source later.
                </span>
              </label>

              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={runIsStale || !retentionConsent || retentionTitle.trim().length === 0}
                  onClick={() => void handleProposeRetainSource()}
                >
                  Retain source locally
                </button>
              </div>
            </section>
          </>
        )}

        {/* B5: Retained sources management */}
        {snapshot && (
          <section className="panel stack-md" aria-labelledby="retained-sources-heading">
            <div>
              <p className="status-label">RETAINED LOCAL SOURCES</p>
              <h2 id="retained-sources-heading">
                Persisted source documents ({snapshot.documents.length})
              </h2>
              <p className="muted small">
                Deleting a retained source atomically removes the document, its retained runs, and
                linked provenance source pointers while preserving your concepts and expressions.
                Any previously downloaded backup files remain under your local file control and
                cannot be remotely revoked.
              </p>
            </div>

            {snapshot.documents.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                No source documents are persisted in IndexedDB.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Length</th>
                      <th>Retained Runs</th>
                      <th>Created</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.documents.map((doc) => {
                      const docRuns = snapshot.runs.filter((r) => r.documentId === doc.id);
                      return (
                        <tr key={doc.id}>
                          <td>
                            <strong>{doc.title}</strong>
                            <div className="mono muted small">{doc.id.slice(0, 8)}</div>
                          </td>
                          <td className="mono">{doc.text.length.toLocaleString('en-US')} chars</td>
                          <td className="mono">{docRuns.length}</td>
                          <td className="mono small">{doc.createdAt}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              aria-label={`Delete retained source ${doc.title}`}
                              onClick={() => void handleProposeDeleteRetained(doc.id)}
                            >
                              Delete source
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>

      <ChangeApprovalDialog
        proposal={pendingEntry?.proposal ?? null}
        busy={applying}
        onApprove={() => void handleApproveAndSave()}
        onCancel={() => {
          proposalSeqRef.current += 1;
          setPendingEntry(null);
        }}
      />
    </>
  );
}
