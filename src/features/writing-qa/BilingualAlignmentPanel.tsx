'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { QaTestFileInput } from './QaTestFileInput';
import type { QaLanguage } from '@/domain/writing-qa';
import {
  ambiguousAlignmentSegmentIds,
  computeSemanticAlignmentSuggestions,
  isBilingualAlignmentRequestFresh,
  markProposalReviewedWithSignatures,
  proposeAlignment,
  reviewedQaSegments,
  segmentDocument,
  SEMANTIC_ALIGNMENT_LIMITS,
  stageSemanticSuggestionIntoProposals,
  type AlignmentProposal,
  type BilingualAlignmentRequestIdentity,
  type SemanticAlignmentSuggestion,
  type SemanticAlignmentSuggestionReport,
} from '@/application/bilingual-alignment';
import {
  captureDocumentSession,
  isDocumentSessionCurrent,
  type DocumentSessionCapture,
} from '@/application/document-session-context';
import type { ParsedDocument } from '@/domain/document-input';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import {
  computeEmbeddingContentDigest,
  convertLocalBatchResultToValidatedRecords,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  type StructuredEmbeddingInputItem,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import type { QaPairedSegment } from '@/domain/writing-qa';

export function BilingualAlignmentPanel({
  onApply,
  onInvalidateAppliedAlignment,
  active=true,getParentState,onDraftChange,sourceLanguage='en',targetLanguage='tr',
}: {
  onApply(segments: QaPairedSegment[]): void;
  onInvalidateAppliedAlignment?: () => void;
  active?:boolean;getParentState?:()=>unknown;onDraftChange?:(value:boolean)=>void;sourceLanguage?:QaLanguage;targetLanguage?:QaLanguage;
}) {
  const {t}=useUiLocale();
  const inputEpoch=useRef(0);
  const captureGuard=()=>{const epoch=inputEpoch.current;const parent=getParentState?.();return ()=>active&&inputEpoch.current===epoch&&getParentState?.()===parent;};
  const context = useDocumentContext();
  const localModel = useLocalModel();
  const [sourceText, setSourceText] = useState('');
  const [targetText, setTargetText] = useState('');
  useEffect(()=>{onDraftChange?.(Boolean(sourceText.trim()||targetText.trim()));},[sourceText,targetText,onDraftChange]);
  const [proposals, setProposals] = useState<AlignmentProposal[] | null>(null);
  const [sourceParsedDocument, setSourceParsedDocument] = useState<ParsedDocument | null>(null);
  const [targetParsedDocument, setTargetParsedDocument] = useState<ParsedDocument | null>(null);
  const [selectedSession, setSelectedSession] = useState<{
    source: DocumentSessionCapture | null;
    target: DocumentSessionCapture | null;
  }>({ source: null, target: null });
  const [hasAppliedPairs, setHasAppliedPairs] = useState(false);
  const [staleAlignmentNotice, setStaleAlignmentNotice] = useState<string | null>(null);

  // Optional local semantic alignment state (RAM-only, discarded on edit/cancel/session change/unmount)
  const [semanticReport, setSemanticReport] = useState<SemanticAlignmentSuggestionReport | null>(
    null,
  );
  const [semanticRunning, setSemanticRunning] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [stagingNotice, setStagingNotice] = useState<string | null>(null);
  const semanticRequestSeqRef = useRef(0);
  const semanticAbortRef = useRef<AbortController | null>(null);
  useEffect(()=>{if(!active){inputEpoch.current++;semanticAbortRef.current?.abort();semanticAbortRef.current=null;semanticRequestSeqRef.current++;setSemanticRunning(false);}},[active]);

  const source = useMemo(
    () => segmentDocument(sourceText, 'source', sourceParsedDocument ?? undefined),
    [sourceText, sourceParsedDocument],
  );
  const target = useMemo(
    () => segmentDocument(targetText, 'target', targetParsedDocument ?? undefined),
    [targetText, targetParsedDocument],
  );
  const ambiguousIds = useMemo(() => ambiguousAlignmentSegmentIds(proposals ?? []), [proposals]);
  const sourceIsCurrent =
    !selectedSession.source || isDocumentSessionCurrent(context.source, selectedSession.source);
  const targetIsCurrent =
    !selectedSession.target || isDocumentSessionCurrent(context.target, selectedSession.target);

  const sourceSessionIdentity = selectedSession.source
    ? `${selectedSession.source.documentId}:${selectedSession.source.sessionId}:${selectedSession.source.epoch}:${selectedSession.source.policyIdentity}`
    : 'manual-source';
  const targetSessionIdentity = selectedSession.target
    ? `${selectedSession.target.documentId}:${selectedSession.target.sessionId}:${selectedSession.target.epoch}:${selectedSession.target.policyIdentity}`
    : 'manual-target';

  const activeBackend =
    localModel.runtimeState.backend === 'webgpu' || localModel.runtimeState.backend === 'wasm'
      ? localModel.runtimeState.backend
      : 'unavailable';

  const latestIdentityRef = useRef<BilingualAlignmentRequestIdentity>({
    requestId: 0,
    sourceText,
    targetText,
    sourceSessionIdentity,
    targetSessionIdentity,
    sourceGeneration: String(
      localModel.runtimeState.loadedSourceGeneration ??
        localModel.state.sourceGeneration ??
        'none',
    ),
    backend: activeBackend,
  });
  latestIdentityRef.current = {
    requestId: semanticRequestSeqRef.current,
    sourceText,
    targetText,
    sourceSessionIdentity,
    targetSessionIdentity,
    sourceGeneration: String(
      localModel.runtimeState.loadedSourceGeneration ??
        localModel.state.sourceGeneration ??
        'none',
    ),
    backend: activeBackend,
  };

  const resetSemanticAndInvalidateIfNeeded = useCallback(
    (reason: string) => {
      if (semanticAbortRef.current) {
        semanticAbortRef.current.abort();
        semanticAbortRef.current = null;
      }
      semanticRequestSeqRef.current += 1;
      setSemanticRunning(false);
      setSemanticReport(null);
      setSemanticError(null);
      setStagingNotice(null);
      if (hasAppliedPairs) {
        setHasAppliedPairs(false);
        setStaleAlignmentNotice(reason);
        onInvalidateAppliedAlignment?.();
      }
    },
    [hasAppliedPairs, onInvalidateAppliedAlignment],
  );

  // If a shared document capture becomes stale after pairs were reviewed/applied, invalidate applied state
  useEffect(() => {
    if ((!sourceIsCurrent || !targetIsCurrent) && hasAppliedPairs) {
      setHasAppliedPairs(false);
      setStaleAlignmentNotice(
        'A selected shared document or its library/profile identity changed after pairs were applied. Applied bilingual pairs were cleared; re-select and re-review before running QA.',
      );
      onInvalidateAppliedAlignment?.();
    }
  }, [sourceIsCurrent, targetIsCurrent, hasAppliedPairs, onInvalidateAppliedAlignment]);

  // Cleanup RAM-only semantic state and abort controller on unmount
  useEffect(() => {
    return () => {
      if (semanticAbortRef.current) {
        semanticAbortRef.current.abort();
        semanticAbortRef.current = null;
      }
    };
  }, []);

  const invalidateAppliedReview=useCallback(()=>{
    inputEpoch.current++;
    if(hasAppliedPairs){setHasAppliedPairs(false);onInvalidateAppliedAlignment?.();setStaleAlignmentNotice(t('alignment.edited'));}
  },[hasAppliedPairs,onInvalidateAppliedAlignment,t]);
  const propose = () => {
    invalidateAppliedReview();
    setProposals(proposeAlignment(source, target));
    if(!hasAppliedPairs)setStaleAlignmentNotice(null);
    setStagingNotice(null);
  };

  const update = (id: string, patch: Partial<AlignmentProposal>) => {
    invalidateAppliedReview();
    setStagingNotice(null);
    setProposals((items) =>
      (items ?? []).map((item) => {
        if (item.id !== id) return item;
        const merged: AlignmentProposal = {
          ...item,
          ...patch,
          reviewedSourceSignatures: undefined,
          reviewedTargetSignatures: undefined,
        };
        if (patch.status === 'reviewed') {
          return markProposalReviewedWithSignatures(merged, source, target);
        }
        return merged;
      }),
    );
  };

  const handleRunSemanticSuggestions = useCallback(async () => {
    if (
      localModel.runtimeState.status !== 'ready' ||
      (localModel.runtimeState.backend !== 'webgpu' &&
        localModel.runtimeState.backend !== 'wasm')
    ) {
      setSemanticError(
        'Local EmbeddingGemma 2 runtime is not ready. Paragraph-order and manual alignment remain available.',
      );
      return;
    }
    if (source.length === 0 || target.length === 0) {
      setSemanticError(
        'Provide both source and target text segments before running semantic STS suggestions.',
      );
      return;
    }

    if (semanticAbortRef.current) {
      semanticAbortRef.current.abort();
    }
    const abortController = new AbortController();
    semanticAbortRef.current = abortController;
    const nextRequestId = semanticRequestSeqRef.current + 1;
    semanticRequestSeqRef.current = nextRequestId;

    const sourceGenerationNum =
      localModel.runtimeState.loadedSourceGeneration ?? localModel.state.sourceGeneration ?? 0;
    const sourceKind: 'local-directory' | 'browser-cache' =
      localModel.state.installSourceKind === 'browser-cache'
        ? 'browser-cache'
        : 'local-directory';

    const expectedIdentity: BilingualAlignmentRequestIdentity = {
      requestId: nextRequestId,
      sourceText,
      targetText,
      sourceSessionIdentity,
      targetSessionIdentity,
      sourceGeneration: String(sourceGenerationNum),
      backend: localModel.runtimeState.backend,
    };

    setSemanticRunning(true);
    setSemanticError(null);
    setStagingNotice(null);

    try {
      const boundedSource = source.slice(0, SEMANTIC_ALIGNMENT_LIMITS.maxSegmentsPerSide);
      const boundedTarget = target.slice(0, SEMANTIC_ALIGNMENT_LIMITS.maxSegmentsPerSide);

      const structuredItems: StructuredEmbeddingInputItem[] = [];
      for (const seg of boundedSource) {
        const trimmed = seg.text.trim();
        const itemId = `src:${seg.id}`;
        const contentDigest = await computeEmbeddingContentDigest({
          kind: 'ephemeral-query',
          itemId,
          surface: trimmed,
          language: 'undetermined',
          taskProfile: 'sts-similarity',
          renderedText: trimmed,
          renderedTitle: null,
        });
        structuredItems.push({
          itemId,
          kind: 'ephemeral-query',
          surface: trimmed,
          language: 'undetermined',
          taskProfile: 'sts-similarity',
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          renderedText: trimmed,
          renderedTitle: null,
          contentDigest,
          freshness: {
            sourceKind,
            sourceGeneration: sourceGenerationNum,
          },
        });
      }

      for (const seg of boundedTarget) {
        const trimmed = seg.text.trim();
        const itemId = `tgt:${seg.id}`;
        const contentDigest = await computeEmbeddingContentDigest({
          kind: 'ephemeral-query',
          itemId,
          surface: trimmed,
          language: 'undetermined',
          taskProfile: 'sts-similarity',
          renderedText: trimmed,
          renderedTitle: null,
        });
        structuredItems.push({
          itemId,
          kind: 'ephemeral-query',
          surface: trimmed,
          language: 'undetermined',
          taskProfile: 'sts-similarity',
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          renderedText: trimmed,
          renderedTitle: null,
          contentDigest,
          freshness: {
            sourceKind,
            sourceGeneration: sourceGenerationNum,
          },
        });
      }

      const batchResult = await localModel.embedTextBatch(
        structuredItems.map((item) => ({ text: item.surface, title: null })),
        'sts-similarity',
        abortController.signal,
      );

      if (
        abortController.signal.aborted ||
        !isBilingualAlignmentRequestFresh(expectedIdentity, {
          ...latestIdentityRef.current,
          requestId: semanticRequestSeqRef.current,
        })
      ) {
        return;
      }

      const converted = convertLocalBatchResultToValidatedRecords({
        items: structuredItems.map((item) => ({
          ...item,
          freshness: {
            sourceKind: batchResult.metadata.sourceKind,
            sourceGeneration: batchResult.metadata.sourceGeneration,
          },
        })),
        batchResult,
        expectedTaskProfile: 'sts-similarity',
      });

      const sourceEmbeddings = new Map<string, ValidatedEmbeddingRecord>();
      const targetEmbeddings = new Map<string, ValidatedEmbeddingRecord>();

      for (const rec of converted.records) {
        if (rec.itemId.startsWith('src:')) {
          sourceEmbeddings.set(rec.itemId.slice(4), rec);
        } else if (rec.itemId.startsWith('tgt:')) {
          targetEmbeddings.set(rec.itemId.slice(4), rec);
        }
      }

      const report = computeSemanticAlignmentSuggestions({
        source,
        target,
        sourceEmbeddings,
        targetEmbeddings,
      });

      // Discard ephemeral vector maps immediately so only lightweight suggestion previews remain
      sourceEmbeddings.clear();
      targetEmbeddings.clear();

      if (
        abortController.signal.aborted ||
        !isBilingualAlignmentRequestFresh(expectedIdentity, {
          ...latestIdentityRef.current,
          requestId: semanticRequestSeqRef.current,
        })
      ) {
        return;
      }

      setSemanticReport(report);
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      setSemanticError(
        err instanceof Error
          ? `Local semantic STS suggestion failed (${err.message}). Paragraph-order and manual review remain unchanged.`
          : 'Local semantic STS suggestion failed. Paragraph-order and manual review remain unchanged.',
      );
    } finally {
      if (semanticRequestSeqRef.current === nextRequestId) {
        setSemanticRunning(false);
      }
    }
  }, [
    localModel,
    source,
    target,
    sourceText,
    targetText,
    sourceSessionIdentity,
    targetSessionIdentity,
  ]);

  const handleCancelSemanticSuggestions = useCallback(() => {
    if (semanticAbortRef.current) {
      semanticAbortRef.current.abort();
      semanticAbortRef.current = null;
    }
    semanticRequestSeqRef.current += 1;
    setSemanticRunning(false);
  }, []);

  const handleStageSuggestion = useCallback(
    (suggestion: SemanticAlignmentSuggestion) => {
      const baseProposals = proposals ?? proposeAlignment(source, target);
      const outcome = stageSemanticSuggestionIntoProposals(baseProposals, suggestion);
      if (outcome.staged) {
        invalidateAppliedReview();
        setProposals(outcome.nextProposals);
        setStagingNotice(
          `Staged ${suggestion.sourceId} ↔ ${suggestion.targetId} as heuristic proposal. Inspect and click "Review pair" to confirm before bilingual QA.`,
        );
      } else if (outcome.blockedReason) {
        setStagingNotice(outcome.blockedReason);
      }
    },
    [proposals, source, target, invalidateAppliedReview],
  );

  const reviewStats = useMemo(() => {
    if (!proposals) return null;
    let reviewed = 0;
    let heuristic = 0;
    let unmatched = 0;
    let rejected = 0;
    let ambiguous = 0;
    for (const item of proposals) {
      const isAmbiguous =
        item.sourceIds.some((id) => ambiguousIds.has(id)) ||
        item.targetIds.some((id) => ambiguousIds.has(id));
      if (isAmbiguous) ambiguous += 1;
      else if (item.status === 'reviewed') reviewed += 1;
      else if (item.status === 'rejected') rejected += 1;
      else if (item.status === 'unmatched') unmatched += 1;
      else heuristic += 1;
    }
    return { reviewed, heuristic, unmatched, rejected, ambiguous };
  }, [proposals, ambiguousIds]);

  const usableQaSegments = useMemo(
    () =>
      proposals
        ? reviewedQaSegments(proposals, source, target, {
            sourceDocumentText: sourceText,
            targetDocumentText: targetText,
          })
        : [],
    [proposals, source, target, sourceText, targetText],
  );

  return (
    <section
      className="panel stack-md"
      aria-labelledby="alignment-heading"
      data-testid="bilingual-alignment"
    >
      <div>
        <p className="status-label">{t('alignment.label')}</p>
        <h3 id="alignment-heading">{t('alignment.title')}</h3>
        <p className="small muted">
          {t('alignment.body')}
        </p>
      </div>

      {staleAlignmentNotice && (
        <div
          className="banner banner-warning"
          role="alert"
          data-testid="alignment-stale-invalidation-banner"
        >
          {staleAlignmentNotice}
        </div>
      )}

      {(context.source || context.target) && (
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          {context.source && (
            <button
              type="button"
              className="button button-secondary btn btn-sm"
              onClick={() => {
                inputEpoch.current++;
                setSourceText(context.source!.parsedDocument.text);
                setSourceParsedDocument(context.source!.parsedDocument);
                setSelectedSession((current) => ({
                  ...current,
                  source: captureDocumentSession(context.source),
                }));
                setProposals(null);
                resetSemanticAndInvalidateIfNeeded(
                  'Source document changed to shared document session; previously applied bilingual pairs were cleared.',
                );
              }}
            >
              {t('alignment.sharedSource')}
            </button>
          )}
          {context.target && (
            <button
              type="button"
              className="button button-secondary btn btn-sm"
              onClick={() => {
                inputEpoch.current++;
                setTargetText(context.target!.parsedDocument.text);
                setTargetParsedDocument(context.target!.parsedDocument);
                setSelectedSession((current) => ({
                  ...current,
                  target: captureDocumentSession(context.target),
                }));
                setProposals(null);
                resetSemanticAndInvalidateIfNeeded(
                  'Target document changed to shared document session; previously applied bilingual pairs were cleared.',
                );
              }}
            >
              {t('alignment.sharedTarget')}
            </button>
          )}
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="alignment-source-input">{t('alignment.source')} ({sourceLanguage})</label>
          <textarea
            id="alignment-source-input" data-testid="alignment-source"
            className="textarea mono"
            rows={5}
            value={sourceText}
            onChange={(event) => {
              inputEpoch.current++;
              setSourceText(event.target.value);
              setSourceParsedDocument(null);
              setSelectedSession((current) => ({ ...current, source: null }));
              setProposals(null);
              resetSemanticAndInvalidateIfNeeded(
                'Source alignment text was edited after pairs were applied. Applied bilingual pairs were cleared; re-propose and review pairs before running QA.',
              );
            }}
          />
          <QaTestFileInput side="source" active={active} captureGuard={captureGuard} onAccept={text=>{inputEpoch.current++;setSourceText(text);setSourceParsedDocument(null);setSelectedSession(current=>({...current,source:null}));setProposals(null);resetSemanticAndInvalidateIfNeeded(t('alignment.edited'));}}/>
        </div>
        <div className="field">
          <label htmlFor="alignment-target-input">{t('alignment.target')} ({targetLanguage})</label>
          <textarea
            id="alignment-target-input" data-testid="alignment-target"
            className="textarea mono"
            rows={5}
            value={targetText}
            onChange={(event) => {
              inputEpoch.current++;
              setTargetText(event.target.value);
              setTargetParsedDocument(null);
              setSelectedSession((current) => ({ ...current, target: null }));
              setProposals(null);
              resetSemanticAndInvalidateIfNeeded(
                'Target alignment text was edited after pairs were applied. Applied bilingual pairs were cleared; re-propose and review pairs before running QA.',
              );
            }}
          />
          <QaTestFileInput side="target" active={active} captureGuard={captureGuard} onAccept={text=>{inputEpoch.current++;setTargetText(text);setTargetParsedDocument(null);setSelectedSession(current=>({...current,target:null}));setProposals(null);resetSemanticAndInvalidateIfNeeded(t('alignment.edited'));}}/>
        </div>
      </div>

      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <button
          type="button"
          className="button button-primary btn btn-primary"
          disabled={!source.length && !target.length}
          onClick={propose}
        >
          {t('alignment.propose')}
        </button>

        <button
          type="button"
          className="button button-secondary btn"
          data-testid="alignment-run-semantic-sts-btn"
          disabled={
            !source.length ||
            !target.length ||
            semanticRunning ||
            localModel.runtimeState.status !== 'ready'
          }
          onClick={() => void handleRunSemanticSuggestions()}
          title={
            localModel.runtimeState.status === 'ready'
              ? 'Compute bounded local symmetric sts-similarity alignment suggestions'
              : 'Requires ready local EmbeddingGemma 2 runtime'
          }
        >
          {semanticRunning
            ? 'Computing local STS suggestions…'
            : 'Suggest semantic pairs (local STS)'}
        </button>

        {semanticRunning && (
          <button
            type="button"
            className="button button-ghost btn btn-sm"
            data-testid="alignment-cancel-semantic-sts-btn"
            onClick={handleCancelSemanticSuggestions}
          >
            {t('alignment.cancel')}
          </button>
        )}

        <span className="tag" data-testid="alignment-local-model-status-tag">
          Local STS:{' '}
          {localModel.runtimeState.status === 'ready'
            ? `Ready (${localModel.runtimeState.backend})`
            : 'Unavailable (paragraph/manual fallback)'}
        </span>
      </div>

      {semanticError && (
        <div
          className="banner banner-warning"
          role="alert"
          data-testid="alignment-semantic-error-banner"
        >
          {semanticError}
        </div>
      )}

      {stagingNotice && (
        <div
          className="banner banner-info"
          role="status"
          data-testid="alignment-staging-notice-banner"
        >
          {stagingNotice}
        </div>
      )}

      {semanticReport && (
        <div
          className="panel panel-subtle stack-sm"
          data-testid="alignment-semantic-suggestions-panel"
        >
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            <div>
              <span className="status-label">
                HEURISTIC LOCAL SEMANTIC ALIGNMENT SUGGESTIONS (STS-SIMILARITY · RAM-ONLY)
              </span>
              <div className="small muted">
                Advisory candidate pairs ranked by symmetric <code>sts-similarity</code> cosine.
                Staging a suggestion creates a <code>heuristic</code> proposal only and never
                overwrites manual <code>reviewed</code> or <code>rejected</code> pairs.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="alignment-clear-semantic-suggestions-btn"
              onClick={() => setSemanticReport(null)}
            >
              {t('alignment.clearSuggestions')}
            </button>
          </div>

          <div
            className="small muted mono"
            data-testid="alignment-semantic-coverage-note"
          >
            Source analyzed: {semanticReport.sourceAnalyzedSegments}/
            {semanticReport.sourceTotalSegments} (omitted: {semanticReport.sourceOmittedSegments}) ·
            Target analyzed: {semanticReport.targetAnalyzedSegments}/
            {semanticReport.targetTotalSegments} (omitted: {semanticReport.targetOmittedSegments}) ·
            Comparisons: {semanticReport.pairComparisonsEvaluated}
            {semanticReport.omissionReasons.length > 0
              ? ` · Notes: ${semanticReport.omissionReasons.join(' ')}`
              : ''}
          </div>

          {semanticReport.suggestions.length === 0 ? (
            <div className="small muted">
              No candidate pairs met the symmetric STS cosine threshold (
              {SEMANTIC_ALIGNMENT_LIMITS.defaultMinCosineSimilarity}).
            </div>
          ) : (
            <div className="stack-xs">
              {semanticReport.suggestions.map((suggestion) => (
                <div
                  key={suggestion.suggestionId}
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                    padding: '0.35rem 0.5rem',
                    border: '1px solid var(--d-border)',
                    borderRadius: '4px',
                  }}
                  data-testid={`alignment-semantic-suggestion-${suggestion.sourceId}-${suggestion.targetId}`}
                >
                  <div className="small" style={{ flex: '1 1 280px' }}>
                    <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                      <span className="tag tag-mono">#{suggestion.rank}</span>
                      <strong>
                        {suggestion.sourceId} [{suggestion.sourceSpan.start},
                        {suggestion.sourceSpan.end}) ↔ {suggestion.targetId} [
                        {suggestion.targetSpan.start},{suggestion.targetSpan.end})
                      </strong>
                      <span className="tag tag-mono">
                        STS cosine {suggestion.cosineSimilarity.toFixed(3)} ({suggestion.backend})
                      </span>
                      <span className="tag">{suggestion.advisoryLabel}</span>
                    </div>
                    <div className="small muted" style={{ marginTop: '0.2rem' }}>
                      <span>Src: &ldquo;{suggestion.sourcePreview}&rdquo;</span> ·{' '}
                      <span>Tgt: &ldquo;{suggestion.targetPreview}&rdquo;</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid={`alignment-stage-suggestion-${suggestion.sourceId}-${suggestion.targetId}`}
                    onClick={() => handleStageSuggestion(suggestion)}
                  >
                    Stage as heuristic pair
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {proposals && reviewStats && (
        <div className="stack-sm">
          <div className="row-inline" data-testid="alignment-review-coverage" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
            <span className="tag tag-green">Reviewed pairs: {reviewStats.reviewed}</span>
            <span className="tag">Heuristic (pending): {reviewStats.heuristic}</span>
            <span className="tag tag-amber">
              Unmatched / Ambiguous: {reviewStats.unmatched + reviewStats.ambiguous}
            </span>
            <span className="tag">Rejected / skipped: {reviewStats.rejected}</span>
          </div>

          {proposals.map((item) => {
            const isAmbiguous =
              item.sourceIds.some((id) => ambiguousIds.has(id)) ||
              item.targetIds.some((id) => ambiguousIds.has(id));
            const statusLabel = isAmbiguous ? 'ambiguous' : item.status;

            return (
              <article
                className="panel panel-subtle stack-sm"
                key={item.id}
                data-testid={`alignment-${item.id}`}
                style={{
                  borderColor:
                    statusLabel === 'reviewed'
                      ? 'var(--d-primary)'
                      : statusLabel === 'ambiguous' || statusLabel === 'unmatched'
                        ? 'var(--d-warning)'
                        : 'var(--d-border)',
                }}
              >
                <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                  <div className="row-inline">
                    <strong>{item.id}</strong>
                    <span
                      className={
                        statusLabel === 'reviewed'
                          ? 'tag tag-green'
                          : statusLabel === 'ambiguous' || statusLabel === 'unmatched'
                            ? 'tag tag-amber'
                            : 'tag'
                      }
                    >
                      {t(`alignment.status.${statusLabel}`)}
                    </span>
                  </div>
                  <span className="small muted">
                    {statusLabel === 'reviewed'
                      ? t('alignment.confirmed-for-bilingual-qa')
                      : statusLabel === 'rejected'
                        ? t('alignment.excluded-from-bilingual-qa')
                        : statusLabel === 'ambiguous'
                          ? t('alignment.resolve-duplicate-segment-assignment-first')
                          : t('alignment.inspect-pair-before-confirming')}
                  </span>
                </div>

                <div className="form-grid">
                  <label className="field small">
                    {t('alignment.source-segments')}
                    <select
                      className="select"
                      multiple
                      value={[...item.sourceIds]}
                      onChange={(event) =>
                        update(item.id, {
                          sourceIds: Array.from(
                            event.target.selectedOptions,
                            (option) => option.value,
                          ),
                          status: 'heuristic',
                        })
                      }
                    >
                      {source.map((segment) => (
                        <option key={segment.id} value={segment.id}>
                          [{segment.start},{segment.end}) {segment.sectionKind}{' '}
                          {segment.text.slice(0, 100)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field small">
                    {t('alignment.target-segments')}
                    <select
                      className="select"
                      multiple
                      value={[...item.targetIds]}
                      onChange={(event) =>
                        update(item.id, {
                          targetIds: Array.from(
                            event.target.selectedOptions,
                            (option) => option.value,
                          ),
                          status: 'heuristic',
                        })
                      }
                    >
                      {target.map((segment) => (
                        <option key={segment.id} value={segment.id}>
                          [{segment.start},{segment.end}) {segment.sectionKind}{' '}
                          {segment.text.slice(0, 100)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="form-grid">
                  <div className="alignment-passage stack-xs">
                    <strong className="small">{t('alignment.sourcePassage')}</strong>
                    <div className="source-context-box reading-passage">
                    {item.sourceIds
                      .map((id) => source.find((part) => part.id === id)?.text)
                      .filter(Boolean)
                      .join('\n\n') || t('alignment.unmatched-source-segment')}
                    </div>
                  </div>
                  <div className="alignment-passage stack-xs">
                    <strong className="small">{t('alignment.targetPassage')}</strong>
                    <div className="source-context-box reading-passage">
                    {item.targetIds
                      .map((id) => target.find((part) => part.id === id)?.text)
                      .filter(Boolean)
                      .join('\n\n') || t('alignment.unmatched-target-segment')}
                    </div>
                  </div>
                </div>

                <div className="row-inline">
                  <button
                    type="button"
                    className="button button-secondary btn btn-sm btn-primary"
                    disabled={!item.sourceIds.length || !item.targetIds.length || isAmbiguous}
                    onClick={() => update(item.id, { status: 'reviewed' })}
                  >
                    {t('alignment.review')}
                  </button>
                  <button
                    type="button"
                    className="button button-ghost btn btn-sm"
                    onClick={() => update(item.id, { status: 'rejected' })}
                  >
                    {t('alignment.reject')}
                  </button>
                </div>
              </article>
            );
          })}

          {(!sourceIsCurrent || !targetIsCurrent) && (
            <p className="banner banner-warning" role="alert">
              A selected document or its library/profile identity changed. Re-select that document
              before applying these alignments.
            </p>
          )}

          <button
            type="button"
            className="button button-primary btn btn-primary"
            disabled={!sourceIsCurrent || !targetIsCurrent || usableQaSegments.length === 0}
            onClick={() => {
              setHasAppliedPairs(true);
              setStaleAlignmentNotice(null);
              onApply(usableQaSegments);
            }}
          >
            {t('alignment.apply')} ({usableQaSegments.length})
          </button>
        </div>
      )}
    </section>
  );
}
