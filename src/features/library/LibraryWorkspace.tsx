'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentStorageNotice } from '@/features/ui-locale/controller-notice-copy';
import { presentScientificWorkflowNotice, presentScientificWorkflowError } from '@/features/ui-locale/scientific-workflow-copy';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildExpectedCanonicalOpSpecs } from '@/domain/canonical-audit-ownership';
import type { PersistedTargetExpectedOpSpec } from '@/domain/review-inbox-persistence';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  applyChange,
  approveChange,
  findHomonymSiblings,
  listLibrary,
  lookupExpressions,
  projectLexiconDuplicateReview,
  proposeChange,
  type LibraryLanguageFilter,
  type LookupMode,
} from '@/application/library';
import {
  buildFocusedTerminologyQueryText,
  formatOptionalScopeKey,
  isSemanticRequestIdentityFresh,
  retrieveTerminologyMatchesWithCoverage,
  ScopedSemanticEmbeddingIndex,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import { AppHeader } from '@/components/AppHeader';
import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';
import type { ChangePayload, ProposedChange } from '@/domain/changes';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import {
  formatLanguageUse,
  type Expression,
  type ExpressionRole,
  type LibrarySnapshot,
  createAssertionRecord,
} from '@/domain/schema';
import { ConceptEditor, type EditorMode } from './ConceptEditor';
import { ExpressionList } from './ExpressionList';
import { ConceptRegister } from './ConceptRegister';
import { LibraryMetrics, LibrarySearchToolbar, LibraryContextualResults, type LexiconPrimaryView } from './LibraryWorkspacePanels';
import { CurationPanel } from './CurationPanel';
import { DuplicateReviewPanel } from './DuplicateReviewPanel';
import { ConceptGraphPanel } from './ConceptGraphPanel';
import { FocusedConceptInspectionBanner } from './FocusedConceptInspectionBanner';
import {
  LibraryMutationGuard,
  shouldApplyLibraryProposal,
  shouldApplyLibrarySnapshot,
} from './library-guards';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import { useOptionalReviewInbox } from '@/features/review-inbox/ReviewInboxProvider';
import { filterUncommittedSharedReviewBatches } from '@/application/review-inbox';
import {
  reconcileSharedReviewBatchAgainstSnapshot,
  type SharedReviewBatchGroup,
} from '@/application/shared-terminology-review';
import type { SavedLexiconSelectionMode } from '@/application/saved-lexicon-review';
import { SavedLexiconAiReviewPanel } from './SavedLexiconAiReviewPanel';

type LanguageFilter = LibraryLanguageFilter;

export function LibraryWorkspace() {
  const { t, locale } = useUiLocale();
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<LexiconPrimaryView>('concepts');
  const [detailedCards, setDetailedCards] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [lookupMode, setLookupMode] = useState<LookupMode>('substring');
  const [languageFilter, setLanguageFilter] = useState<LanguageFilter>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | ExpressionRole>('all');

  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [focusedExpressionId, setFocusedExpressionId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>({ kind: 'idle' });
  const [editorKey, setEditorKey] = useState(0);

  // G02: Cross-page multi-select and Saved Lexicon AI Review state
  const [selectedConceptIds, setSelectedConceptIds] = useState<Set<string>>(() => new Set());
  const [currentPageConceptIds, setCurrentPageConceptIds] = useState<readonly string[]>([]);
  const [aiReviewInitialMode, setAiReviewInitialMode] = useState<
    SavedLexiconSelectionMode | undefined
  >(undefined);
  const [pendingCanonicalQueue, setPendingCanonicalQueue] = useState<
    readonly SharedReviewBatchGroup[]
  >([]);
  const pendingCanonicalQueueRef = useRef<readonly SharedReviewBatchGroup[]>(pendingCanonicalQueue);
  pendingCanonicalQueueRef.current = pendingCanonicalQueue;
  const [activeCanonicalGroup, setActiveCanonicalGroup] =
    useState<SharedReviewBatchGroup | null>(null);
  const activeCanonicalGroupRef = useRef<SharedReviewBatchGroup | null>(activeCanonicalGroup);
  activeCanonicalGroupRef.current = activeCanonicalGroup;

  const [pendingProposal, setPendingProposal] = useState<ProposedChange | null>(null);
  const [applying, setApplying] = useState(false);

  const globalSearch = useOptionalGlobalSearch();
  const reviewInbox = useOptionalReviewInbox();
  const editorModeRef = useRef<EditorMode>(editorMode);
  editorModeRef.current = editorMode;

  // Shared local EmbeddingGemma 2 semantic index coordinator (retrieval-document + bounded STS partition)
  const { runtimeState: localModelRuntimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const semanticIndex: ScopedSemanticEmbeddingIndex | null =
    semanticIdx?.index ?? null;
  const localRuntimeReady = localModelRuntimeState.status === 'ready';
  const activeDocumentScope = semanticIdx?.state.activeDocumentScope ?? null;
  const activeDocumentScopeKey = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const [ephemeralSearchQueryRecord, setEphemeralSearchQueryRecord] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [searchQueryLoading, setSearchQueryLoading] = useState(false);
  const [searchQueryError, setSearchQueryError] = useState<string | null>(null);
  const searchQuerySeqRef = useRef(0);
  const searchQueryAbortRef = useRef<AbortController | null>(null);

  const mountedRef = useRef(true);
  const snapshotLoadSeqRef = useRef(0);
  const proposalSeqRef = useRef(0);
  const snapshotRef = useRef<LibrarySnapshot | null>(null);
  const pendingProposalRef = useRef<ProposedChange | null>(null);
  const mutationGuardRef = useRef(new LibraryMutationGuard());
  const selfApplyingRevisionRef = useRef(false);

  pendingProposalRef.current = pendingProposal;

  const loadSnapshot = useCallback(async (): Promise<LibrarySnapshot | null> => {
    const loadSeq = ++snapshotLoadSeqRef.current;
    if (mountedRef.current) {
      setLoading(true);
      setStorageError(null);
    }
    try {
      const repo = getBrowserLibraryRepository();
      const loaded = await listLibrary(repo);
      if (
        !shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        return null;
      }
      snapshotRef.current = loaded;
      setSnapshot(loaded);
      const activeIds = new Set(loaded.concepts.map((c) => c.id));
      setSelectedConceptIds((prev) => {
        if (prev.size === 0) return prev;
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (activeIds.has(id)) {
            next.add(id);
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      const openPending = pendingProposalRef.current;
      if (openPending && openPending.payload.baseLibraryRevision !== loaded.libraryRevision) {
        proposalSeqRef.current += 1;
        setPendingProposal(null);
        setActiveCanonicalGroup(null);
        setPendingCanonicalQueue([]);
        setActionError(
          `STALE: Library moved to revision ${loaded.libraryRevision}; open change proposal targeting revision ${openPending.payload.baseLibraryRevision} was invalidated.`,
        );
      }
      return loaded;
    } catch (error) {
      if (
        !shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        return null;
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to open browser-local IndexedDB storage.';
      setStorageError(message);
      snapshotRef.current = null;
      setSnapshot(null);
      return null;
    } finally {
      if (
        shouldApplyLibrarySnapshot({
          mounted: mountedRef.current,
          capturedSeq: loadSeq,
          currentSeq: snapshotLoadSeqRef.current,
        })
      ) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSnapshot();
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision(() => {
      if (!mountedRef.current || selfApplyingRevisionRef.current) return;
      proposalSeqRef.current += 1;
      void loadSnapshot();
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [loadSnapshot]);

  // Honor read-only deep navigation /library?concept=<conceptId> from Extraction workbench
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const conceptParam = params.get('concept');
    if (conceptParam && conceptParam.trim().length > 0) {
      setSelectedConceptId(conceptParam);
      setViewMode('concepts');
    }
  }, []);

  // FC-B07: Consume one-shot RAM-only Global Search focus intents for exact concepts/expressions
  const pendingFocusToken = globalSearch?.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (!globalSearch || !snapshot || pendingFocusToken === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (
        candidate,
      ): candidate is Extract<
        typeof candidate,
        { kind: 'lexicon-concept' | 'lexicon-expression' }
      > =>
        candidate.kind === 'lexicon-concept' || candidate.kind === 'lexicon-expression',
    );
    if (!intent) return;

    if (snapshot.libraryGeneration !== intent.expectedGeneration) {
      setActionError(
        'Global Search target belongs to a previous library generation and was not selected.',
      );
      return;
    }

    if (intent.kind === 'lexicon-concept') {
      const targetConcept = snapshot.concepts.find(
        (c) => c.id === intent.conceptId && c.lifecycleStatus !== 'merged',
      );
      if (!targetConcept) {
        setActionError(
          'Global Search target concept is no longer available in this library snapshot.',
        );
        return;
      }
      setActionError(null);
      setSearchQuery('');
      setLanguageFilter('all');
      setRoleFilter('all');
      setSelectedConceptId(targetConcept.id);
      setFocusedExpressionId(null);
      setViewMode('concepts');
      return;
    }

    if (intent.kind === 'lexicon-expression') {
      const targetExpr = snapshot.expressions.find(
        (e) => e.id === intent.expressionId && e.conceptId === intent.conceptId,
      );
      const targetConcept = snapshot.concepts.find(
        (c) => c.id === intent.conceptId && c.lifecycleStatus !== 'merged',
      );
      if (!targetExpr || !targetConcept) {
        setActionError(
          'Global Search target expression is no longer available in this library snapshot.',
        );
        return;
      }
      setActionError(null);
      setSearchQuery('');
      setLanguageFilter('all');
      setRoleFilter('all');
      setSelectedConceptId(targetConcept.id);
      setFocusedExpressionId(targetExpr.id);
      setViewMode('expressions');
    }
  }, [globalSearch, pendingFocusToken, snapshot]);

  // FC-B07: Register unsaved-state navigation guard for open editor or pending change proposal
  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'library-workspace',
      route: '/library',
      hasUnsavedChanges: () =>
        editorModeRef.current.kind !== 'idle' || pendingProposalRef.current !== null,
      summary: () =>
        pendingProposalRef.current
          ? 'Lexicon has a pending change proposal awaiting approval.'
          : 'Lexicon has an open concept/expression editor with unsaved changes.',
    });
  }, [globalSearch]);

  const filteredExpressions = useMemo(() => {
    if (!snapshot) return [];
    return lookupExpressions(snapshot, {
      query: searchQuery,
      mode: lookupMode,
      language: languageFilter,
      role: roleFilter,
    });
  }, [snapshot, searchQuery, lookupMode, languageFilter, roleFilter]);

  const filteredConceptIds = useMemo(
    () => new Set(filteredExpressions.map((e) => e.conceptId)),
    [filteredExpressions],
  );

  const matchingPageIds = useMemo(
    () => currentPageConceptIds.filter((id) => filteredConceptIds.has(id)),
    [currentPageConceptIds, filteredConceptIds],
  );

  const inboxPendingCount = useMemo(
    () =>
      reviewInbox?.evaluations.filter(
        (ev) =>
          ev.humanTargetStatus !== 'committed' && ev.humanTargetStatus !== 'applied',
      ).length ?? 0,
    [reviewInbox?.evaluations],
  );

  const handleToggleConceptSelection = useCallback((conceptId: string) => {
    setSelectedConceptIds((prev) => {
      const next = new Set(prev);
      if (next.has(conceptId)) {
        next.delete(conceptId);
      } else {
        next.add(conceptId);
      }
      return next;
    });
  }, []);

  const handleSelectConceptIds = useCallback((ids: readonly string[]) => {
    setSelectedConceptIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleClearConceptSelection = useCallback(() => {
    setSelectedConceptIds(new Set());
  }, []);

  const handleOpenAiReview = useCallback((mode?: SavedLexiconSelectionMode) => {
    setAiReviewInitialMode(mode);
    setViewMode('ai-review');
  }, []);

  const duplicateProjection = useMemo(() => {
    if (!snapshot) return null;
    return projectLexiconDuplicateReview(snapshot);
  }, [snapshot]);

  const selectedConceptDetails = useMemo(() => {
    if (!snapshot || !selectedConceptId) return null;
    const concept = snapshot.concepts.find((c) => c.id === selectedConceptId);
    if (!concept) return null;
    const expressions = snapshot.expressions.filter((e) => e.conceptId === concept.id);
    const siblings = findHomonymSiblings(snapshot, concept.id);
    const relations = snapshot.relations.filter(
      (r) => r.fromConceptId === concept.id || r.toConceptId === concept.id,
    );
    return { concept, expressions, siblings, relations };
  }, [snapshot, selectedConceptId]);

  const trimmedSearchQuery = searchQuery.trim();
  const searchFocusedSpec = useMemo(
    () =>
      buildFocusedTerminologyQueryText({
        surface: trimmedSearchQuery,
        includeContextInDenseQuery: false,
      }),
    [trimmedSearchQuery],
  );

  const searchTargetIdentityKey = `lexicon-search::${languageFilter}::${roleFilter}`;
  const libraryGeneration = snapshot?.libraryGeneration ?? 'none';
  const libraryRevision = snapshot?.libraryRevision ?? -1;
  const activeBackend = activeDocumentScope?.space.backend ?? null;
  const currentIndexVersion = semanticIdx?.indexVersion ?? 0;

  const searchLiveIdentityRef = useRef<SemanticRequestIdentity>({
    requestId: 0,
    rawQuery: trimmedSearchQuery,
    focusedQueryText: searchFocusedSpec.focusedQueryText,
    targetKey: searchTargetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  });

  searchLiveIdentityRef.current = {
    requestId: searchQuerySeqRef.current,
    rawQuery: trimmedSearchQuery,
    focusedQueryText: searchFocusedSpec.focusedQueryText,
    targetKey: searchTargetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: `${libraryGeneration}:${libraryRevision}`,
    backend: activeBackend,
    indexVersion: currentIndexVersion,
    documentScopeKey: activeDocumentScopeKey,
  };

  useEffect(() => {
    searchQueryAbortRef.current?.abort();
    searchQueryAbortRef.current = null;
    searchQuerySeqRef.current += 1;
    setEphemeralSearchQueryRecord(null);
    setSearchQueryError(null);
    setSearchQueryLoading(false);
  }, [
    trimmedSearchQuery,
    languageFilter,
    roleFilter,
    libraryGeneration,
    libraryRevision,
    activeBackend,
    currentIndexVersion,
    activeDocumentScopeKey,
    localRuntimeReady,
  ]);

  useEffect(() => {
    return () => {
      searchQueryAbortRef.current?.abort();
      searchQueryAbortRef.current = null;
      searchQuerySeqRef.current += 1;
    };
  }, []);

  const handleRunLexiconSemanticSearch = async () => {
    if (
      !trimmedSearchQuery ||
      !semanticIdx?.embedFocusedQuery ||
      !localRuntimeReady
    ) {
      return;
    }
    searchQueryAbortRef.current?.abort();
    const controller = new AbortController();
    searchQueryAbortRef.current = controller;
    const seq = ++searchQuerySeqRef.current;

    const capturedIdentity: SemanticRequestIdentity = {
      ...searchLiveIdentityRef.current,
      requestId: seq,
    };
    searchLiveIdentityRef.current = capturedIdentity;

    setSearchQueryLoading(true);
    setSearchQueryError(null);
    try {
      const langHint =
        languageFilter === 'en' || languageFilter === 'tr'
          ? languageFilter
          : 'undetermined';
      const rec = await semanticIdx.embedFocusedQuery(
        searchFocusedSpec.focusedQueryText,
        langHint,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !isSemanticRequestIdentityFresh(capturedIdentity, {
          ...searchLiveIdentityRef.current,
          requestId: searchQuerySeqRef.current,
        })
      ) {
        return;
      }
      setEphemeralSearchQueryRecord(rec);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== searchQuerySeqRef.current
      ) {
        return;
      }
      setEphemeralSearchQueryRecord(null);
      setSearchQueryError(
        err instanceof Error
          ? err.message
          : 'Could not compute local semantic query vector; contextual lexical matches stay active.',
      );
    } finally {
      if (seq === searchQuerySeqRef.current) {
        setSearchQueryLoading(false);
      }
    }
  };

  const contextualSearchReport = useMemo(() => {
    if (!snapshot || !trimmedSearchQuery) return null;
    return retrieveTerminologyMatchesWithCoverage({
      surface: trimmedSearchQuery,
      snapshot,
      includeContextLexicalFields: true,
      includeArchived: false,
      languageFilter,
      roleFilter,
      embeddingIndex: semanticIndex ?? undefined,
      documentScope: activeDocumentScope,
      queryEmbedding: ephemeralSearchQueryRecord,
      topK: 6,
    });
  }, [
    snapshot,
    trimmedSearchQuery,
    languageFilter,
    roleFilter,
    semanticIndex,
    currentIndexVersion,
    activeDocumentScope,
    ephemeralSearchQueryRecord,
  ]);


  const handlePropose = async (payload: ChangePayload) => {
    if (!snapshot || mutationGuardRef.current.isApplying()) return;
    const proposalSeq = ++proposalSeqRef.current;
    const capturedRevision = snapshot.libraryRevision;
    setActionError(null);
    setStatusNotice(null);
    const proposal = await proposeChange(snapshot, payload);
    if (
      !shouldApplyLibraryProposal({
        mounted: mountedRef.current,
        applying: mutationGuardRef.current.isApplying(),
        capturedSeq: proposalSeq,
        currentSeq: proposalSeqRef.current,
        capturedRevision,
        currentRevision: snapshotRef.current?.libraryRevision ?? null,
      })
    ) {
      return;
    }
    setPendingProposal(proposal);
  };

  const handleProposeCanonicalBatches = async (
    batchGroups: readonly SharedReviewBatchGroup[],
  ) => {
    if (!snapshot || batchGroups.length === 0 || mutationGuardRef.current.isApplying()) return;
    const { uncommittedBatches, alreadyCommittedBatches } =
      filterUncommittedSharedReviewBatches({
        batchGroups,
        snapshot,
      });

    if (uncommittedBatches.length === 0) {
      setStatusNotice(
        `All ${alreadyCommittedBatches.length} planned batch(es) are already recorded in canonical library revision ${snapshot.libraryRevision}. No duplicate changes were queued.`,
      );
      return;
    }

    if (reviewInbox) {
      await reviewInbox.registerApprovedCanonicalPlan({
        sourceKind: 'saved-lexicon',
        batchGroups: uncommittedBatches,
        libraryGeneration: snapshot.libraryGeneration,
        snapshot,
      });
    }

    const first = uncommittedBatches[0]!;
    const rest = uncommittedBatches.slice(1);
    setActiveCanonicalGroup(first);
    activeCanonicalGroupRef.current = first;
    setPendingCanonicalQueue(rest);
    pendingCanonicalQueueRef.current = rest;
    await handlePropose(first.batchPayload);
  };

  const handleAssertExpression = async (expression: Expression) => {
    if (!snapshot || mutationGuardRef.current.isApplying()) return;
    setActionError(null);
    setStatusNotice(null);
    const now = new Date().toISOString();
    try {
      await handlePropose({
        schemaVersion: 2,
        libraryGeneration: snapshot.libraryGeneration,
        batchId: crypto.randomUUID(),
        baseLibraryRevision: snapshot.libraryRevision,
        ops: [
          {
            kind: 'assertExpression',
            opId: crypto.randomUUID(),
            id: expression.id,
            expectedRevision: expression.revision,
            assertion: createAssertionRecord({
              id: crypto.randomUUID(),
              expressionId: expression.id,
              value: expression.text,
              recordRevision: expression.revision + 1,
              assertedAt: now,
            }),
          },
        ],
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setActionError(error instanceof Error ? error.message : 'Unable to propose assertion.');
    }
  };

  const handleApproveAndSave = async () => {
    const proposalToCommit = pendingProposal;
    if (!proposalToCommit || !mutationGuardRef.current.tryAcquireApply()) return;
    const committedGroup = activeCanonicalGroupRef.current;
    const remainingQueue = pendingCanonicalQueueRef.current;
    selfApplyingRevisionRef.current = true;
    proposalSeqRef.current += 1;
    setApplying(true);
    setActionError(null);
    setStatusNotice(null);
    try {
      const repo = getBrowserLibraryRepository();
      const approval = approveChange(proposalToCommit);
      if (committedGroup && reviewInbox) {
        await reviewInbox.registerApprovedCanonicalPlan({
          sourceKind: 'saved-lexicon',
          batchGroups: [
            {
              ...committedGroup,
              batchPayload: proposalToCommit.payload,
            },
          ],
          libraryGeneration: proposalToCommit.payload.libraryGeneration,
          snapshot: snapshot ?? undefined,
        });
      }
      const result = await applyChange(repo, proposalToCommit, approval);

      if (!mountedRef.current) return;

      if (result.status === 'applied' || result.status === 'replay') {
        setPendingProposal(null);
        setEditorMode({ kind: 'idle' });
        const freshSnapshot = await loadSnapshot();
        if (!mountedRef.current) return;

        if (committedGroup && reviewInbox) {
          const committedOpIdsByTarget: Record<string, readonly string[]> = {};
          const committedExpectedOpsByTarget: Record<
            string,
            readonly PersistedTargetExpectedOpSpec[]
          > = {};
          const committedProposalIdsByTarget: Record<string, readonly string[]> = {};
          const batchOpSpecs = buildExpectedCanonicalOpSpecs(
            proposalToCommit.payload,
            snapshot ?? freshSnapshot ?? undefined,
          );
          const opSpecById = new Map(batchOpSpecs.map((o) => [o.opId, o]));
          if (committedGroup.targetOpSpecs) {
            for (const [tid, spec] of Object.entries(committedGroup.targetOpSpecs)) {
              committedOpIdsByTarget[tid] = spec.opIds;
              committedProposalIdsByTarget[tid] = spec.proposalIds;
              committedExpectedOpsByTarget[tid] = spec.opIds
                .map((opId) => opSpecById.get(opId))
                .filter((s): s is NonNullable<typeof s> => Boolean(s))
                .map((s) => ({
                  opId: s.opId,
                  kind: s.kind,
                  recordIds: [...s.recordIds],
                }));
            }
          }
          await reviewInbox.recordCanonicalCommitReceipt({
            sourceKind: 'saved-lexicon',
            targetIds: committedGroup.targetIds,
            batchId: proposalToCommit.payload.batchId,
            canonicalProposalDigest: proposalToCommit.digest,
            batchTotalOpCount: proposalToCommit.payload.ops.length,
            committedRevision: result.revision,
            libraryGeneration: result.generation,
            committedOpIdsByTarget,
            committedExpectedOpsByTarget,
            committedProposalIdsByTarget,
          });
        }

        if (remainingQueue.length > 0 && freshSnapshot) {
          const { uncommittedBatches } = filterUncommittedSharedReviewBatches({
            batchGroups: remainingQueue,
            snapshot: freshSnapshot,
          });
          if (uncommittedBatches.length === 0) {
            setActiveCanonicalGroup(null);
            activeCanonicalGroupRef.current = null;
            setPendingCanonicalQueue([]);
            pendingCanonicalQueueRef.current = [];
            setStatusNotice(
              `Saved approved changes locally (library revision ${result.revision}).`,
            );
          } else {
            const nextGroup = uncommittedBatches[0]!;
            const rest = uncommittedBatches.slice(1);
            const reconciled = reconcileSharedReviewBatchAgainstSnapshot(
              nextGroup.batchPayload,
              freshSnapshot,
            );
            if (reconciled.ok) {
              const updatedNextGroup: SharedReviewBatchGroup = {
                ...nextGroup,
                batchPayload: reconciled.payload,
              };
              setActiveCanonicalGroup(updatedNextGroup);
              activeCanonicalGroupRef.current = updatedNextGroup;
              setPendingCanonicalQueue(rest);
              pendingCanonicalQueueRef.current = rest;
              const nextProposal = await proposeChange(freshSnapshot, reconciled.payload);
              if (!mountedRef.current) return;
              setPendingProposal(nextProposal);
              setStatusNotice(
                `Saved batch locally (library revision ${result.revision}). Next sequential batch (${rest.length + 1} remaining) is ready for approval.`,
              );
            } else {
              const remainingTargetIds = Array.from(
                new Set(uncommittedBatches.flatMap((g) => g.targetIds)),
              );
              if (reviewInbox && remainingTargetIds.length > 0) {
                await reviewInbox.markCanonicalPlanStopped({
                  sourceKind: 'saved-lexicon',
                  targetIds: remainingTargetIds,
                  reasonKind: 'stale-revision',
                  libraryGeneration: freshSnapshot.libraryGeneration,
                });
              }
              setActiveCanonicalGroup(null);
              activeCanonicalGroupRef.current = null;
              setPendingCanonicalQueue([]);
              pendingCanonicalQueueRef.current = [];
              setActionError(
                `Batch saved at revision ${result.revision}, but next queued batch could not be reconciled safely: ${reconciled.reason}`,
              );
            }
          }
        } else {
          setActiveCanonicalGroup(null);
          activeCanonicalGroupRef.current = null;
          setPendingCanonicalQueue([]);
          pendingCanonicalQueueRef.current = [];
          setStatusNotice(
            result.status === 'applied'
              ? `Saved approved change locally (library revision ${result.revision}).`
              : `Change batch already recorded at revision ${result.revision} (idempotent replay).`,
          );
        }
      } else {
        const stoppedTargetIds = Array.from(
          new Set([
            ...(committedGroup?.targetIds ?? []),
            ...remainingQueue.flatMap((g) => g.targetIds),
          ]),
        );
        if (reviewInbox && stoppedTargetIds.length > 0 && snapshotRef.current) {
          await reviewInbox.markCanonicalPlanStopped({
            sourceKind: 'saved-lexicon',
            targetIds: stoppedTargetIds,
            reasonKind: result.status === 'conflict' ? 'stale-revision' : 'failed-or-cancelled',
            libraryGeneration: snapshotRef.current.libraryGeneration,
          });
        }
        setPendingProposal(null);
        setActiveCanonicalGroup(null);
        activeCanonicalGroupRef.current = null;
        setPendingCanonicalQueue([]);
        pendingCanonicalQueueRef.current = [];
        if (result.status === 'conflict') {
          await loadSnapshot();
          if (!mountedRef.current) return;
        }
        setActionError(`${result.status.toUpperCase()}: ${result.reason}`);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const stoppedTargetIds = Array.from(
        new Set([
          ...(committedGroup?.targetIds ?? []),
          ...remainingQueue.flatMap((g) => g.targetIds),
        ]),
      );
      if (reviewInbox && stoppedTargetIds.length > 0 && snapshotRef.current) {
        await reviewInbox.markCanonicalPlanStopped({
          sourceKind: 'saved-lexicon',
          targetIds: stoppedTargetIds,
          reasonKind: 'failed-or-cancelled',
          libraryGeneration: snapshotRef.current.libraryGeneration,
        });
      }
      setPendingProposal(null);
      setActiveCanonicalGroup(null);
      activeCanonicalGroupRef.current = null;
      setPendingCanonicalQueue([]);
      pendingCanonicalQueueRef.current = [];
      setActionError(
        error instanceof Error ? error.message : 'Unexpected error while saving approved change.',
      );
    } finally {
      selfApplyingRevisionRef.current = false;
      mutationGuardRef.current.releaseApply();
      if (mountedRef.current) {
        setApplying(false);
      }
    }
  };

  const storageUnavailable = Boolean(storageError) || loading || !snapshot;
  const showInspector = !snapshot || !!selectedConceptDetails || editorMode.kind !== 'idle';

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container-wide lexicon-workspace">
        <div className="workspace-header">
          <div>
            <p className="eyebrow">{t('lexicon.eyebrow')}</p>
            <h1>{t('nav.lexicon')}</h1>
            <p className="muted small">
              {t('lexicon.b03.aConceptIsAScientificMeaning')}
            </p>
          </div>
          <div className="row-inline">
            <button
              type="button"
              className="btn"
              onClick={() => void loadSnapshot()}
              disabled={loading}
            >
              {t('lexicon.b03.refreshSavedTerminology')}
            </button>
            <button
              type="button"
              className={viewMode === 'ai-review' ? 'btn btn-primary' : 'btn'}
              data-testid="lexicon-open-ai-review-btn"
              disabled={storageUnavailable || applying}
              onClick={() =>
                handleOpenAiReview(
                  selectedConceptIds.size > 0
                    ? 'selected-ids'
                    : 'current-filter',
                )
              }
            >
              {locale === 'tr' ? 'AI ile İncele' : 'Review with AI'}
              {selectedConceptIds.size > 0 ? ` (${selectedConceptIds.size})` : ''}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={storageUnavailable || applying}
              onClick={() => {
                if (mutationGuardRef.current.isApplying()) return;
                setActionError(null);
                setEditorMode({ kind: 'create-concept' });
                setEditorKey((k) => k + 1);
              }}
            >
              {t('lexicon.b03.newConcept')}
            </button>
          </div>
        </div>

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>{t('closure.storageUnavailable')}</strong> {presentStorageNotice(locale, storageError)} {t('closure.library.noFallback')}
          </div>
        )}

        {actionError && (
          <div className="banner banner-error" role="alert">
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <span>
                <strong>{t('closure.library.rejected')}</strong> {presentScientificWorkflowError(locale, actionError)}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setActionError(null);
                  void loadSnapshot();
                }}
              >
                {t('lexicon.reloadRevision')}
              </button>
            </div>
          </div>
        )}

        {statusNotice && (
          <div className="banner banner-success" role="status">
            {presentScientificWorkflowNotice(locale, statusNotice)}
          </div>
        )}

        {snapshot && (
          <LibraryMetrics snapshot={snapshot}
            duplicateClusterCount={duplicateProjection?.clusters.length ?? 0} />
        )}



        <section className="panel lexicon-lookup-panel" aria-label={t('lexicon.directFilters')}>
              <LibrarySearchToolbar
                lookupMode={lookupMode} setLookupMode={setLookupMode}
                searchQuery={searchQuery} setSearchQuery={setSearchQuery}
                languageFilter={languageFilter} setLanguageFilter={setLanguageFilter}
                roleFilter={roleFilter} setRoleFilter={setRoleFilter}
                viewMode={viewMode}
                setViewMode={(mode) => {
                  if (mode === 'ai-review') handleOpenAiReview();
                  else setViewMode(mode);
                }}
                storageUnavailable={storageUnavailable || pendingProposal !== null || applying}
                duplicateClusterCount={duplicateProjection?.clusters.length ?? 0}
                relationCount={snapshot?.relations.length ?? 0}
                inboxPendingCount={inboxPendingCount}
              />
        </section>
        <div
          className="lexicon-split-grid"
          style={
            !showInspector
              ? { gridTemplateColumns: 'minmax(0, 1fr)' }
              : undefined
          }
        >
          <div className="stack-md">
            <section className="panel" aria-label={t('lexicon.records')}>


              {loading ? (
                <div className="empty-state">
                  <p>{t('lexicon.b03.loadingSavedTerminology')}</p>
                </div>
              ) : !snapshot ? (
                <div className="empty-state">
                  <h3>{t('lexicon.b03.libraryInaccessible')}</h3>
                  <p>{t('lexicon.b03.localIndexeddbCouldNotBeOpened')}</p>
                </div>
              ) : viewMode === 'ai-review' ? (
                <SavedLexiconAiReviewPanel
                  snapshot={snapshot}
                  focusedConceptId={selectedConceptId}
                  selectedConceptIds={selectedConceptIds}
                  currentPageConceptIds={matchingPageIds}
                  filteredConceptIds={filteredConceptIds}
                  initialSelectionMode={aiReviewInitialMode}
                  disabled={storageUnavailable || applying}
                  onInspectConcept={(conceptId) => {
                    setSelectedConceptId(conceptId);
                    setFocusedExpressionId(null);
                  }}
                  onReturnToRegister={() => setViewMode('concepts')}
                  onProposeCanonicalBatches={handleProposeCanonicalBatches}
                />
              ) : viewMode === 'duplicates' ? (
                <DuplicateReviewPanel
                  snapshot={snapshot}
                  selectedConceptId={selectedConceptId}
                  embeddingIndex={semanticIndex ?? undefined}
                  indexVersion={currentIndexVersion}
                  activeDocumentScope={activeDocumentScope}
                  runtimeReady={localRuntimeReady}
                  onEmbedFocusedQuery={semanticIdx?.embedFocusedQuery}
                  disabled={storageUnavailable || applying}
                  onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                  onPropose={handlePropose}
                />
              ) : viewMode === 'graph' && snapshot.concepts.length === 0 ? (
                <div className="empty-state" data-testid="lexicon-empty-graph">
                  <h3>{t('lexicon.b03.noActiveConceptsToConnect')}</h3>
                  <p>{t('lexicon.b03.addOrRestoreActiveConceptsBefore')}</p>
                </div>
              ) : viewMode === 'graph' ? (
                <div className="stack-md">
                  <div className="collapsible-drawer stack-sm">
                    <div className="collapsible-drawer-header">
                      <div>
                        <strong className="small">
                          {t('lexicon.neighborAdvisory')} (
                          {semanticIdx && semanticIdx.state.stsSummary.indexedCount > 0
                            ? t('lexicon.stsReady') + ' ' + semanticIdx.state.stsSummary.indexedCount + ' ' + t('lexicon.b03.concepts')
                            : t('lexicon.lexicalActive')}
                          )
                        </strong>
                        <p className="muted small" style={{ margin: 0 }}>
                          {t('lexicon.stsBody')}
                        </p>
                      </div>
                      {semanticIdx && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="lexicon-compute-sts-btn"
                          disabled={
                            !localRuntimeReady ||
                            semanticIdx.state.stsSummary.runningCount > 0 ||
                            !snapshot.concepts.some(c=>c.lifecycleStatus==='active')
                          }
                          onClick={() =>
                            void semanticIdx.buildBoundedStsVectors({ maxConcepts: 80 })
                          }
                          title={
                            localRuntimeReady
                              ? t('lexicon.stsHelp')
                              : t('retrieval.loadHelp')
                          }
                        >
                          {semanticIdx.state.stsSummary.runningCount > 0
                            ? t('lexicon.stsComputing')
                            : t('lexicon.stsCompute')}
                        </button>
                      )}
                    </div>
                  </div>
                  <ConceptGraphPanel
                    snapshot={snapshot}
                    selectedConceptId={selectedConceptId}
                    embeddingIndex={semanticIndex ?? undefined}
                    indexVersion={semanticIdx?.indexVersion ?? 0}
                    stsScope={semanticIdx?.state.activeStsScope ?? null}
                    disabled={storageUnavailable || applying}
                    onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                    onPropose={handlePropose}
                  />
                </div>
              ) : snapshot.concepts.length === 0 ? (
                <div className="empty-state">
                  <h3>{t('lexicon.b03.yourTerminologyLibraryIsEmpty')}</h3>
                  <p>
                    {t('lexicon.b03.noConceptsOrExpressionsAreSaved')}
                  </p>
                  <div className="row-inline" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={storageUnavailable || applying}
                      onClick={() => {
                        if (mutationGuardRef.current.isApplying()) return;
                        setEditorMode({ kind: 'create-concept' });
                        setEditorKey((k) => k + 1);
                      }}
                    >
                      {t('lexicon.b03.createFirstConcept')}
                    </button>
                    {globalSearch && editorMode.kind === 'idle' && ([
                      ['/extraction', locale === 'tr' ? 'Metinden terim bul' : 'Find terms in text'],
                      ['/exchange', locale === 'tr' ? 'Örnek liste içe aktar' : 'Import a test list'],
                    ] as const).map(([route, label]) => (
                      <button key={route} className="btn" type="button"
                        disabled={storageUnavailable || applying}
                        onClick={event => globalSearch.navigateFromShell({
                          kind: 'workspace-route', route, label,
                        }, event.currentTarget)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="stack-md">
                  <div className="row-inline lexicon-view-heading">
                    <div><h2>{t('lexicon.b03.directMatches')}</h2><p className="small muted">{t('lexicon.b03.onlyExpressionsMatchingTheSelectedLookup')}</p></div>
                    {viewMode === 'concepts' && <button type="button" className="btn btn-sm"
                      data-testid="lexicon-detailed-view" aria-pressed={detailedCards}
                      onClick={() => setDetailedCards(value => !value)}>
                      {detailedCards ? (t('lexicon.b03.compactRegister')) : (t('lexicon.b03.detailedCards'))}
                    </button>}
                  </div>
                  {viewMode === 'concepts' && !detailedCards ? (
                    <ConceptRegister key={JSON.stringify([searchQuery, lookupMode, languageFilter, roleFilter])}
                      snapshot={snapshot} matchedExpressions={filteredExpressions} selectedConceptId={selectedConceptId}
                      selectedConceptIds={selectedConceptIds}
                      onToggleConceptSelection={handleToggleConceptSelection}
                      onSelectConceptIds={handleSelectConceptIds}
                      onClearConceptSelection={handleClearConceptSelection}
                      onOpenAiReview={handleOpenAiReview}
                      onVisiblePageConceptIdsChange={setCurrentPageConceptIds}
                      onSelectConcept={(conceptId) => {
                        setSelectedConceptId(conceptId);
                        setFocusedExpressionId(null);
                      }} />
                  ) : null}


                  {(viewMode === 'expressions' || (viewMode === 'concepts' && detailedCards)) && <ExpressionList
                    viewMode={viewMode}
                    snapshot={snapshot}
                    filteredExpressions={filteredExpressions}
                    selectedConceptId={selectedConceptId}
                    disabled={storageUnavailable}
                    onSelectConcept={(conceptId) => setSelectedConceptId(conceptId)}
                    onAddExpression={(concept) => {
                      setActionError(null);
                      setSelectedConceptId(concept.id);
                      setEditorMode({ kind: 'add-expression', concept });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditConceptMetadata={(concept) => {
                      setActionError(null);
                      setSelectedConceptId(concept.id);
                      setEditorMode({ kind: 'edit-concept-metadata', concept });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditExpression={(expression) => {
                      setActionError(null);
                      setSelectedConceptId(expression.conceptId);
                      setEditorMode({ kind: 'edit-expression', expression });
                      setEditorKey((k) => k + 1);
                    }}
                    onEditLexicalMetadata={(expression) => {
                      setActionError(null);
                      setSelectedConceptId(expression.conceptId);
                      setEditorMode({ kind: 'edit-expression-lexical-metadata', expression });
                      setEditorKey((k) => k + 1);
                    }}
                    onAssertExpression={(expression) => void handleAssertExpression(expression)}
                  />}
                  {contextualSearchReport && (
                    <LibraryContextualResults
                      contextualSearchReport={contextualSearchReport}
                      lookupMode={lookupMode}
                      canEmbedFocusedQuery={Boolean(semanticIdx?.embedFocusedQuery)}
                      hasSearchQuery={Boolean(trimmedSearchQuery)}
                      localRuntimeReady={localRuntimeReady}
                      searchQueryLoading={searchQueryLoading}
                      searchQueryError={searchQueryError}
                      hasEphemeralSearchQueryRecord={Boolean(ephemeralSearchQueryRecord)}
                      onRunSemanticSearch={() => void handleRunLexiconSemanticSearch()}
                      onCancelSemanticSearch={() => {
                        searchQuerySeqRef.current += 1;
                        searchQueryAbortRef.current?.abort();
                        searchQueryAbortRef.current = null;
                        setEphemeralSearchQueryRecord(null);
                        setSearchQueryLoading(false);
                        setSearchQueryError('Local similarity request cancelled; contextual lexical results remain.');
                      }}
                      onInspectConcept={(conceptId, expressionId) => {
                        setSelectedConceptId(conceptId);
                        if (expressionId && viewMode === 'expressions') {
                          setFocusedExpressionId(expressionId);
                        } else {
                          setFocusedExpressionId(null);
                        }
                      }}
                    />
                  )}
                </div>
              )}
            </section>

            {snapshot && (
              <details open={snapshot.concepts.length > 0} data-testid="lexicon-record-tools">
                <summary>{t('curation.title')} · {t('curation.memory')}</summary>
                <CurationPanel
                  snapshot={snapshot}
                  disabled={storageUnavailable || applying}
                  onPropose={handlePropose}
                />
              </details>
            )}
          </div>

          {showInspector && (
            <div className="stack-md lexicon-inspector-column" data-editor-open={editorMode.kind !== 'idle'}>
          {snapshot && (editorMode.kind !== 'idle' || !selectedConceptDetails) ? (
            <ConceptEditor
              key={`${editorMode.kind}-${editorKey}`}
              mode={editorMode}
              snapshot={snapshot}
              disabled={storageUnavailable}
              onCancel={() => setEditorMode({ kind: 'idle' })}
              onPropose={handlePropose}
              onValidationError={(msg) => setActionError(msg)}
              onSwitchToAddExpression={(targetConcept) => {
                setActionError(null);
                setSelectedConceptId(targetConcept.id);
                setEditorMode({ kind: 'add-expression', concept: targetConcept });
                setEditorKey((k) => k + 1);
              }}
            />
          ) : !snapshot ? (
            <section className="panel" data-testid="lexicon-editor-availability"
              data-editor-availability={loading ? 'loading' : 'unavailable'}
              aria-busy={loading}>
              <p className="status-label">{t('lexicon.editorPanel')}</p>
              <h2>{t(loading ? 'lexicon.loadingEditorTitle' : 'lexicon.storageRequired')}</h2>
              <p className="muted small">{t(loading ? 'lexicon.loadingEditorBody' : 'lexicon.storageEditor')}</p>
            </section>
          ) : null}
        {selectedConceptDetails && (
          <FocusedConceptInspectionBanner
            details={selectedConceptDetails}
            snapshot={snapshot!}
            disabled={storageUnavailable || applying || pendingProposal !== null || editorMode.kind !== 'idle'}
            showExpressionActions={viewMode === 'concepts' && !detailedCards}
            matchedExpressionIds={new Set(filteredExpressions.map(e => e.id))}
            onEditExpression={(expression) => {
              setActionError(null);
              setEditorMode({ kind: 'edit-expression', expression });
              setEditorKey((k) => k + 1);
            }}
            onEditLexicalMetadata={(expression) => {
              setActionError(null);
              setEditorMode({ kind: 'edit-expression-lexical-metadata', expression });
              setEditorKey((k) => k + 1);
            }}
            onAssertExpression={(expression) => void handleAssertExpression(expression)}
            onAddExpression={(concept) => {
              setEditorMode({ kind: 'add-expression', concept });
              setEditorKey((k) => k + 1);
            }}
            onEditMetadata={(concept) => {
              setEditorMode({ kind: 'edit-concept-metadata', concept });
              setEditorKey((k) => k + 1);
            }}
            onClearFocus={() => {
              setSelectedConceptId(null);
              setFocusedExpressionId(null);
            }}
            onSelectSiblingConcept={(conceptId) => {
              setSelectedConceptId(conceptId);
              setFocusedExpressionId(null);
            }}
          />
        )}

        {focusedExpressionId && selectedConceptDetails && (() => {
          const focusedExpr = selectedConceptDetails.expressions.find(
            (e) => e.id === focusedExpressionId,
          );
          if (!focusedExpr) return null;
          return (
            <div
              className="banner banner-info focused-record-highlight"
              role="status"
              data-testid="lexicon-focused-expression-banner"
              data-expression-id={focusedExpr.id}
            >
              <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span>
                  <strong>{t('lexicon.focusedReadOnly')}</strong>{' '}
                  <span className="mono">{focusedExpr.text}</span>{' '}
                  <span className="tag">{focusedExpr.role}</span>{' '}
                  <span className="tag tag-mono">{formatLanguageUse(focusedExpr.language)}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setFocusedExpressionId(null)}
                >
                  {t('lexicon.clearHighlight')}
                </button>
              </div>
            </div>
          );
        })()}
          </div>
          )}
        </div>
      </main>

      <ChangeApprovalDialog
        proposal={pendingProposal}
        busy={applying}
        onApprove={() => void handleApproveAndSave()}
        onCancel={() => {
          const cancelledTargetIds = Array.from(
            new Set([
              ...(activeCanonicalGroupRef.current?.targetIds ?? []),
              ...pendingCanonicalQueueRef.current.flatMap((g) => g.targetIds),
            ]),
          );
          if (reviewInbox && cancelledTargetIds.length > 0 && snapshotRef.current) {
            void reviewInbox.markCanonicalPlanStopped({
              sourceKind: 'saved-lexicon',
              targetIds: cancelledTargetIds,
              reasonKind: 'failed-or-cancelled',
              libraryGeneration: snapshotRef.current.libraryGeneration,
            });
          }
          setPendingProposal(null);
          setActiveCanonicalGroup(null);
          activeCanonicalGroupRef.current = null;
          setPendingCanonicalQueue([]);
          pendingCanonicalQueueRef.current = [];
        }}
      />
    </>
  );
}

