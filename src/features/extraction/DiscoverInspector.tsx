'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentCandidateSignal } from './candidate-quality-copy';
import { presentRetrievalExplanation, presentRetrievalRejection } from '@/features/ui-locale/retrieval-copy';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItem } from '@/application/curation-cart';
import { evaluateCandidateDuplicatePreflight } from '@/application/library';
import type { ReviewGroup } from '@/application/review-groups';
import {
  buildFocusedTerminologyQueryText,
  formatOptionalScopeKey,
  isSemanticRequestIdentityFresh,
  retrieveTerminologyMatchesWithCoverage,
  type ScopedSemanticEmbeddingIndex,
  type SemanticRequestIdentity,
} from '@/application/semantic-similarity';
import type { ImradSection } from '@/domain/phrasebank';
import type { RankedCandidate } from '@/domain/ranking';
import type { LanguageUse, LibrarySnapshot, Occurrence } from '@/domain/schema';
import type {
  EmbeddingIndexScopeKey,
  ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  inferDiscoverExpressionLanguage,
  type DiscoverSourceLanguageMode,
} from './bulk-approval-coordinator';

export interface DiscoverInspectorProps {
  runId?: string;
  researchField?: string;
  selectedGroup: ReviewGroup | null;
  selectedOccurrence: Occurrence | null;
  selectedRanked: RankedCandidate | null;
  qualityAssessment?: ScientificCandidateAssessment;
  sourceText: string;
  sourceLanguage?: DiscoverSourceLanguageMode;
  snapshot: LibrarySnapshot | null;
  cartItems: readonly CurationCartItem[];
  rejectedOccurrenceIds: ReadonlySet<string>;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  indexVersion?: number;
  activeDocumentScope?: EmbeddingIndexScopeKey | null;
  runtimeReady?: boolean;
  onEmbedFocusedQuery?: (
    queryText: string,
    language?: string,
    signal?: AbortSignal,
  ) => Promise<ValidatedEmbeddingRecord>;
  onSelectOccurrence: (occurrenceId: string) => void;
  onCreateConcept: (occurrence: Occurrence, homonymOverrideReason?: string) => void;
  onLinkToExistingConcept: (occurrence: Occurrence, targetConceptId?: string) => void;
  onStageCandidate: (occurrence: Occurrence, homonymOverrideReason?: string) => void;
  onRejectOccurrence: (occurrenceId: string) => void;
  onOpenFullSource?: () => void;
  onRouteToPhrasebank?: (surface: string, section: ImradSection) => void;
}

export function DiscoverInspector({
  runId,
  researchField,
  selectedGroup,
  selectedOccurrence,
  selectedRanked,
  qualityAssessment,
  sourceText,
  sourceLanguage = 'en',
  snapshot,
  cartItems,
  rejectedOccurrenceIds,
  embeddingIndex,
  indexVersion = 0,
  activeDocumentScope = null,
  runtimeReady = false,
  onEmbedFocusedQuery,
  onSelectOccurrence,
  onCreateConcept,
  onLinkToExistingConcept,
  onStageCandidate,
  onRejectOccurrence,
  onOpenFullSource,
  onRouteToPhrasebank,
}: DiscoverInspectorProps) {
  const { t, locale } = useUiLocale();
  const [homonymOverrideReason, setHomonymOverrideReason] = useState('');
  const [phraseSection, setPhraseSection] = useState<ImradSection | ''>('');
  const [includeContextInDenseQuery, setIncludeContextInDenseQuery] = useState(false);
  const [ephemeralQueryRecord, setEphemeralQueryRecord] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const querySeqRef = useRef(0);
  const queryAbortRef = useRef<AbortController | null>(null);

  const activeOccurrence =
    selectedOccurrence ?? selectedGroup?.occurrences[0] ?? null;
  const activeSurface =
    selectedGroup?.displaySurface ?? activeOccurrence?.surface ?? '';
  const activeLanguage: LanguageUse = inferDiscoverExpressionLanguage(
    activeSurface,
    sourceLanguage,
  );

  const contextSnippet = useMemo(() => {
    if (!activeOccurrence || !sourceText) return null;
    const start = Math.max(0, activeOccurrence.start - 80);
    const end = Math.min(sourceText.length, activeOccurrence.end + 80);
    const before = sourceText.slice(start, activeOccurrence.start);
    const exact = sourceText.slice(activeOccurrence.start, activeOccurrence.end);
    const after = sourceText.slice(activeOccurrence.end, end);
    return { before, exact, after };
  }, [activeOccurrence, sourceText]);

  const contextSnippetPlainText = useMemo(() => {
    if (!contextSnippet) return '';
    return `${contextSnippet.before}${contextSnippet.exact}${contextSnippet.after}`
      .replace(/\s+/g, ' ')
      .trim();
  }, [contextSnippet]);

  const focusedQuerySpec = useMemo(
    () =>
      buildFocusedTerminologyQueryText({
        surface: activeSurface,
        includeContextInDenseQuery,
        domainContext: researchField,
        contextSnippet: contextSnippetPlainText,
      }),
    [activeSurface, includeContextInDenseQuery, researchField, contextSnippetPlainText],
  );

  const scopeKeyString = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const targetIdentityKey = `${runId ?? 'no-run'}::${selectedGroup?.key ?? 'no-group'}::${activeOccurrence?.id ?? 'no-occ'}::${activeOccurrence?.start ?? -1}-${activeOccurrence?.end ?? -1}`;
  const sourceGenerationKey = `${runId ?? 'no-run'}::${sourceLanguage}::${researchField ?? ''}`;
  const libraryGeneration = snapshot?.libraryGeneration ?? 'none';
  const libraryRevision = snapshot?.libraryRevision ?? -1;
  const activeBackend = activeDocumentScope?.space.backend ?? null;

  const liveIdentityRef = useRef<SemanticRequestIdentity>({
    requestId: 0,
    rawQuery: activeSurface.trim(),
    focusedQueryText: focusedQuerySpec.focusedQueryText,
    targetKey: targetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: sourceGenerationKey,
    backend: activeBackend,
    indexVersion,
    documentScopeKey: scopeKeyString,
  });

  liveIdentityRef.current = {
    requestId: querySeqRef.current,
    rawQuery: activeSurface.trim(),
    focusedQueryText: focusedQuerySpec.focusedQueryText,
    targetKey: targetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGeneration: sourceGenerationKey,
    backend: activeBackend,
    indexVersion,
    documentScopeKey: scopeKeyString,
  };

  // Clear and abort ephemeral query vector whenever any selection, occurrence, run, library, or scope identity changes
  useEffect(() => {
    queryAbortRef.current?.abort();
    queryAbortRef.current = null;
    querySeqRef.current += 1;
    setEphemeralQueryRecord(null);
    setQueryError(null);
    setQueryLoading(false);
  }, [
    activeSurface,
    focusedQuerySpec.focusedQueryText,
    targetIdentityKey,
    libraryGeneration,
    libraryRevision,
    sourceGenerationKey,
    activeBackend,
    indexVersion,
    scopeKeyString,
    runtimeReady,
  ]);

  useEffect(() => {
    return () => {
      queryAbortRef.current?.abort();
      queryAbortRef.current = null;
      querySeqRef.current += 1;
    };
  }, []);

  const handleRunFocusedHybridQuery = async () => {
    if (!activeSurface.trim() || !onEmbedFocusedQuery || !runtimeReady) return;
    queryAbortRef.current?.abort();
    const controller = new AbortController();
    queryAbortRef.current = controller;
    const seq = ++querySeqRef.current;

    const capturedIdentity: SemanticRequestIdentity = {
      ...liveIdentityRef.current,
      requestId: seq,
    };
    liveIdentityRef.current = capturedIdentity;

    setQueryLoading(true);
    setQueryError(null);
    try {
      const langTag =
        activeLanguage.kind === 'language'
          ? activeLanguage.tag
          : activeLanguage.kind === 'shared'
            ? 'shared'
            : 'undetermined';
      const rec = await onEmbedFocusedQuery(
        focusedQuerySpec.focusedQueryText,
        langTag,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        !isSemanticRequestIdentityFresh(capturedIdentity, {
          ...liveIdentityRef.current,
          requestId: querySeqRef.current,
        })
      ) {
        return;
      }
      setEphemeralQueryRecord(rec);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        seq !== querySeqRef.current
      ) {
        return;
      }
      setEphemeralQueryRecord(null);
      setQueryError('local-query-failed');
    } finally {
      if (seq === querySeqRef.current) {
        setQueryLoading(false);
      }
    }
  };

  const duplicatePreflight = useMemo(() => {
    if (!snapshot || !activeSurface) return null;
    return evaluateCandidateDuplicatePreflight({
      snapshot,
      mode: { kind: 'create-concept' },
      text: activeSurface,
      language: activeLanguage,
      homonymOverride:
        homonymOverrideReason.trim().length >= 3
          ? {
              confirmed: true,
              reason: homonymOverrideReason.trim(),
              libraryGeneration: snapshot.libraryGeneration,
              baseLibraryRevision: snapshot.libraryRevision,
              observedSurface: activeSurface,
              language: activeLanguage,
            }
          : null,
    });
  }, [snapshot, activeSurface, activeLanguage, homonymOverrideReason]);

  const activeMatchingConcepts = useMemo(
    () =>
      duplicatePreflight?.matchingConcepts.filter(
        (c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch,
      ) ?? [],
    [duplicatePreflight],
  );

  // Single coherent retrieval pass for both coverage diagnostics and ranked suggestions
  const retrievalReport = useMemo(() => {
    if (!snapshot || !activeSurface.trim()) return null;
    return retrieveTerminologyMatchesWithCoverage({
      surface: activeSurface,
      snapshot,
      includeContextLexicalFields: true,
      embeddingIndex,
      documentScope: activeDocumentScope,
      queryEmbedding: ephemeralQueryRecord,
      topK: 6,
    });
  }, [
    snapshot,
    activeSurface,
    embeddingIndex,
    indexVersion,
    activeDocumentScope,
    ephemeralQueryRecord,
  ]);

  const hybridCoverage = retrievalReport
    ? {
        mode: retrievalReport.mode,
        denseIndexedCount: retrievalReport.coverage.denseIndexedCount,
        totalEligibleCount: retrievalReport.coverage.totalEligibleCount,
        denseMissingCount: retrievalReport.coverage.denseMissingCount,
        denseStaleCount: retrievalReport.coverage.denseStaleCount,
        denseIncompatibleCount: retrievalReport.coverage.denseIncompatibleCount,
        denseRejectionReason: retrievalReport.denseRejectionReason,
      }
    : null;

  const semanticSuggestions = retrievalReport?.suggestions ?? [];

  const isStagedInCart = useMemo(() => {
    if (!activeSurface) return false;
    const norm = activeSurface.trim().toLowerCase();
    return cartItems.some((item) => item.surface.trim().toLowerCase() === norm);
  }, [cartItems, activeSurface]);

  const isRejected = activeOccurrence
    ? rejectedOccurrenceIds.has(activeOccurrence.id)
    : false;

  const activeOccIndexInGroup = useMemo(() => {
    if (!selectedGroup || !activeOccurrence) return -1;
    return selectedGroup.occurrences.findIndex((o) => o.id === activeOccurrence.id);
  }, [selectedGroup, activeOccurrence]);

  const handleCycleGroupOccurrence = (delta: -1 | 1) => {
    if (!selectedGroup || selectedGroup.occurrences.length === 0) return;
    const base = activeOccIndexInGroup >= 0 ? activeOccIndexInGroup : 0;
    const nextIdx =
      (base + delta + selectedGroup.occurrences.length) %
      selectedGroup.occurrences.length;
    const target = selectedGroup.occurrences[nextIdx];
    if (target) onSelectOccurrence(target.id);
  };

  if (!selectedGroup && !activeOccurrence) {
    return (
      <aside
        className="panel stack-sm"
        data-testid="discover-contextual-inspector"
      >
        <p className="status-label">{t('discover.b03.selectedTerm')}</p>
        <h3 style={{ margin: 0 }}>{t('discover.b03.candidateOccurrenceInspector')}</h3>
        <p className="muted small" style={{ margin: 0 }}>
          {t('discover.b03.selectAReviewGroupOrOccurrence')}
        </p>
      </aside>
    );
  }

  return (
    <aside
      className="panel stack-md"
      data-testid="discover-contextual-inspector"
      style={{ fontSize: '0.84rem' }}
    >
      <div style={{ borderBottom: '1px solid var(--d-border)', paddingBottom: '0.65rem' }}>
        <p className="status-label" style={{ marginBottom: '0.2rem' }}>
          {t('discover.b03.selectedTerm')}
        </p>
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <h3 style={{ margin: 0, fontSize: '1.08rem', wordBreak: 'break-word' }}>
            {activeSurface}
          </h3>
          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            {activeMatchingConcepts.length > 0 && (
              <span
                className="tag"
                data-testid="inspector-badge-in-lexicon"
                style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }}
              >
                {t('discover.b03.alreadyInLexicon')} ({activeMatchingConcepts.length})
              </span>
            )}
            {isStagedInCart && (
              <span
                className="tag"
                data-testid="inspector-badge-staged"
                style={{ backgroundColor: '#eff6ff', color: '#1e40af', fontWeight: 600 }}
              >
                {t('discover.b03.stagedInCart')}
              </span>
            )}
            {isRejected && (
              <span
                className="tag"
                style={{ backgroundColor: '#fef2f2', color: '#991b1b', fontWeight: 600 }}
              >
                {t('discover.b03.rejectedInSession')}
              </span>
            )}
          </div>
        </div>

        <div className="muted small" style={{ marginTop: '0.35rem' }}>
          {t('inspector.normalized')} <code>{selectedGroup?.normalizedSurface ?? activeSurface}</code>
          {activeOccurrence && (
            <>
              {' '}
              &middot; {t('inspector.span')} <code>[{activeOccurrence.start}, {activeOccurrence.end})</code>{' '}
              &middot; {t('inspector.state')} <code>{t(`occurrence.${activeOccurrence.state}`)}</code>
            </>
          )}
        </div>
      </div>

      {activeOccurrence && (
        <div
          className="stack-sm"
          style={{
            padding: '0.65rem',
            backgroundColor: 'var(--d-bg)',
            borderRadius: '6px',
            border: '1px solid var(--d-border)',
          }}
        >
          <div className="row-between">
            <strong className="small" style={{ textTransform: 'uppercase' }}>
              {t('inspector.action')}
            </strong>
            <span className="small muted">
              {activeMatchingConcepts.length > 0
                ? t('inspector.savedOrHomonym')
                : qualityAssessment?.category === 'academic-phraseology'
                  ? t('inspector.routePhrase')
                  : qualityAssessment?.category === 'low-priority-fragment-or-noise' ||
                      qualityAssessment?.category === 'study-local-label'
                    ? t('inspector.lowPriority')
                    : t('inspector.saveOrLink')}
            </span>
          </div>

          {duplicatePreflight && duplicatePreflight.status !== 'clear' && (
            <div
              data-testid="inspector-duplicate-warning"
              className="small"
              style={{
                padding: '0.55rem 0.65rem',
                borderRadius: '4px',
                backgroundColor: 'var(--d-warning-surface)',
                border: '1px solid #fde68a',
                color: 'var(--d-warning)',
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                {locale === 'en' ? duplicatePreflight.message : t(`preflight.${duplicatePreflight.status}`)}
              </div>
              {activeMatchingConcepts.map((m) => (
                <div
                  key={m.conceptId}
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    gap: '0.4rem',
                    marginTop: '0.25rem',
                  }}
                >
                  <span>
                    <strong>{m.preferredLabel}</strong> ({m.conceptId.slice(0, 8)})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onLinkToExistingConcept(activeOccurrence, m.conceptId)}
                  >
                    {t('inspector.linkTo')} {m.preferredLabel}
                  </button>
                </div>
              ))}

              <div style={{ marginTop: '0.45rem' }}>
                <input
                  type="text"
                  className="input"
                  aria-label={t('inspector.homonymReason')}
                  placeholder={t('inspector.homonymPlaceholder')}
                  value={homonymOverrideReason}
                  onChange={(e) => setHomonymOverrideReason(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
            </div>
          )}

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                onCreateConcept(
                  activeOccurrence,
                  homonymOverrideReason.trim() || undefined,
                )
              }
            >
              {activeMatchingConcepts.length > 0
                ? t('inspector.distinct')
                : t('inspector.create')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onLinkToExistingConcept(activeOccurrence)}
            >
              {t('inspector.link')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={isStagedInCart}
              onClick={() =>
                onStageCandidate(
                  activeOccurrence,
                  homonymOverrideReason.trim() || undefined,
                )
              }
            >
              {isStagedInCart ? t('inspector.alreadyStaged') : t('inspector.stage')}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onRejectOccurrence(activeOccurrence.id)}
            >
              {t('inspector.reject')}
            </button>
          </div>

          {onRouteToPhrasebank && (
            <div
              className="row-inline"
              style={{
                gap: '0.35rem',
                flexWrap: 'wrap',
                marginTop: '0.25rem',
                paddingTop: '0.45rem',
                borderTop: '1px solid var(--d-border)',
              }}
            >
              <label htmlFor="inspector-phrasebank-section" className="small muted">
                {t('inspector.phraseSection')}
              </label>
              <select
                id="inspector-phrasebank-section"
                aria-label={t('inspector.phraseSectionAria')}
                className="select"
                style={{ width: 'auto', minHeight: '1.9rem', padding: '0.15rem 0.45rem', fontSize: '0.76rem' }}
                value={phraseSection}
                onChange={(e) => setPhraseSection(e.target.value as ImradSection | '')}
              >
                <option value="">{t('inspector.sectionChoose')}</option>
                <option value="introduction">{t('inspector.sectionIntro')}</option>
                <option value="methods">{t('inspector.sectionMethods')}</option>
                <option value="results">{t('inspector.sectionResults')}</option>
                <option value="discussion">{t('inspector.sectionDiscussion')}</option>
                <option value="conclusion">{t('inspector.sectionConclusion')}</option>
                <option value="general">{t('inspector.sectionGeneral')}</option>
              </select>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="inspector-route-phrasebank-btn"
                disabled={!phraseSection}
                onClick={() => {
                  if (phraseSection) {
                    onRouteToPhrasebank(activeSurface, phraseSection);
                  }
                }}
              >
                {t('inspector.savePhrase')}
              </button>
            </div>
          )}
        </div>
      )}

      {contextSnippet && (
        <div>
          <div className="row-between" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <strong className="small" style={{ textTransform: 'uppercase' }}>
              {t('inspector.passage')}
            </strong>
            <div className="row-inline" style={{ gap: '0.3rem' }}>
              {selectedGroup && selectedGroup.occurrences.length > 1 && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCycleGroupOccurrence(-1)}
                  >
                    {t('inspector.previous')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleCycleGroupOccurrence(1)}
                  >
                    {t('inspector.next')}
                  </button>
                </>
              )}
              {onOpenFullSource && (
                <button
                  type="button"
                  className="btn btn-sm btn-subtle"
                  data-testid="inspector-open-full-source-btn"
                  onClick={onOpenFullSource}
                >
                  {t('inspector.openSource')}
                </button>
              )}
            </div>
          </div>
          <div
            className="reading-passage"
            style={{
              marginTop: '0.35rem',
              padding: '0.75rem',
              borderRadius: '4px',
              backgroundColor: 'var(--d-surface)',
              border: '1px solid var(--d-border)',
              fontSize: '0.86rem',
              lineHeight: 1.55,
            }}
          >
            <span>&hellip;{contextSnippet.before}</span>
            <mark
              style={{
                backgroundColor: 'var(--d-primary-soft)',
                color: 'var(--d-text)',
                padding: '0.05rem 0.25rem',
                borderRadius: '2px',
                fontWeight: 600,
              }}
            >
              {contextSnippet.exact}
            </mark>
            <span>{contextSnippet.after}&hellip;</span>
          </div>
        </div>
      )}

      {qualityAssessment && (
        <div
          data-testid="inspector-scientific-quality"
          style={{
            padding: '0.65rem',
            borderRadius: '6px',
            backgroundColor: 'var(--d-bg)',
            border: '1px solid var(--d-border)',
          }}
        >
          <div
            className="row-inline"
            style={{
              justifyContent: 'space-between',
              gap: '0.4rem',
              marginBottom: '0.35rem',
            }}
          >
            <strong className="small" style={{ textTransform: 'uppercase' }}>
              {t('inspector.why')}
            </strong>
            <span className="tag">
              {t(`candidatePriority.${qualityAssessment.priorityTier}`)} &middot; {locale === 'en' ? qualityAssessment.category : t(`candidateCategory.${qualityAssessment.category}`)}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.78rem' }}>
            {qualityAssessment.signals.map((sig) => {
              const copy = presentCandidateSignal(locale, sig, qualityAssessment);
              return (
                <li key={sig.code} style={{ marginBottom: '0.2rem' }}>
                  <strong>{copy.label}:</strong> {copy.explanation}
                </li>
              );
            })}
          </ul>
          <p className="muted small" style={{ margin: '0.35rem 0 0 0', fontSize: '0.75rem' }}>
            {t('inspector.notVerification')}
          </p>
        </div>
      )}

      {selectedGroup && (
        <div>
          <strong className="small" style={{ textTransform: 'uppercase' }}>
            {t('inspector.forms')} ({selectedGroup.occurrenceCount})
          </strong>
          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
            {selectedGroup.variants.map((v) => (
              <span key={v.surface} className="tag">
                {v.surface} (&times;{v.count})
              </span>
            ))}
          </div>
          <div
            className="row-inline"
            style={{
              gap: '0.35rem',
              flexWrap: 'wrap',
              marginTop: '0.45rem',
              maxHeight: '110px',
              overflowY: 'auto',
            }}
          >
            {selectedGroup.occurrences.map((occ, idx) => {
              const isCurr = occ.id === activeOccurrence?.id;
              return (
                <button
                  key={occ.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSelectOccurrence(occ.id)}
                  style={{
                    borderColor: isCurr ? 'var(--d-primary)' : undefined,
                    fontWeight: isCurr ? 600 : 400,
                  }}
                >
                  #{idx + 1} [{occ.start}..{occ.end}]
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div
        data-testid="inspector-semantic-matches"
        style={{
          padding: '0.65rem',
          borderRadius: '6px',
          backgroundColor: 'var(--d-bg)',
          border: '1px solid var(--d-border)',
        }}
      >
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
        >
          <strong className="small" style={{ textTransform: 'uppercase' }}>
            {t('inspector.matches')}
          </strong>
          {onEmbedFocusedQuery && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="inspector-run-hybrid-btn"
              disabled={!runtimeReady || !activeSurface || queryLoading}
              onClick={() => void handleRunFocusedHybridQuery()}
              title={
                runtimeReady
                  ? t('retrieval.queryHelp')
                  : t('retrieval.loadHelp')
              }
            >
              {queryLoading
                ? t('retrieval.embedding')
                : ephemeralQueryRecord
                  ? t('retrieval.rerunHybrid')
                  : t('retrieval.runHybrid')}
            </button>
          )}
        </div>
        {onEmbedFocusedQuery && (
          <label
            className="checkbox-row small"
            style={{ marginTop: '0.3rem', fontSize: '0.75rem' }}
          >
            <input
              type="checkbox"
              data-testid="inspector-include-context-query-checkbox"
              checked={includeContextInDenseQuery}
              onChange={(e) => setIncludeContextInDenseQuery(e.target.checked)}
            />
            <span>
              {t('inspector.contextQuery')}
            </span>
          </label>
        )}
        {hybridCoverage && (
          <div
            className="muted small"
            data-testid="inspector-semantic-coverage"
            style={{ marginTop: '0.25rem', fontSize: '0.74rem' }}
          >
            {hybridCoverage.mode === 'hybrid-rrf'
              ? t('retrieval.hybridCoverage').replace('{indexed}', String(hybridCoverage.denseIndexedCount)).replace('{total}', String(hybridCoverage.totalEligibleCount)).replace('{missing}', String(hybridCoverage.denseMissingCount)).replace('{stale}', String(hybridCoverage.denseStaleCount > 0 ? ', ' + hybridCoverage.denseStaleCount + ' ' + t('retrieval.stale') : '')).replace('{incompatible}', String(hybridCoverage.denseIncompatibleCount > 0 ? ', ' + hybridCoverage.denseIncompatibleCount + ' ' + t('retrieval.incompatible') : ''))
              : t('retrieval.lexicalCoverage').replace('{total}', String(hybridCoverage.totalEligibleCount)).replace('{query}', String(ephemeralQueryRecord ? t('retrieval.ready') : t('retrieval.notRun')))}
            {hybridCoverage.denseRejectionReason && (
              <div style={{ color: 'var(--d-warning)', marginTop: '0.15rem' }}>
                {t('retrieval.fallback')} {presentRetrievalRejection(locale, hybridCoverage.denseRejectionReason)}
              </div>
            )}
          </div>
        )}
        {queryError && (
          <p className="small" style={{ color: 'var(--danger)', margin: '0.25rem 0 0 0' }}>
            {t('retrieval.queryFailed')}
          </p>
        )}
        {semanticSuggestions.length === 0 ? (
          <p className="muted small" style={{ margin: '0.3rem 0 0 0' }}>
            {t('inspector.noSimilar')}
          </p>
        ) : (
          <div className="stack-sm" style={{ marginTop: '0.4rem' }}>
            {semanticSuggestions.map((sug) => {
              const isExactOrPrefix = sug.exactMatchTier !== 'none';
              return (
                <div
                  key={sug.conceptId}
                  data-testid={`inspector-lexicon-suggestion-${sug.conceptId}`}
                  style={{
                    padding: '0.45rem 0.55rem',
                    borderRadius: '4px',
                    backgroundColor: 'var(--d-surface)',
                    border: '1px solid var(--d-border)',
                    fontSize: '0.78rem',
                  }}
                >
                  <div
                    className="row-inline"
                    style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
                  >
                    <strong>
                      {sug.preferredLabel}{' '}
                      <span className="muted" style={{ fontWeight: 400 }}>
                        ({sug.domain})
                      </span>
                    </strong>
                    <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
                      <span
                        className="tag"
                        style={
                          sug.exactCaseMatched
                            ? { backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }
                            : isExactOrPrefix
                              ? { backgroundColor: '#eff6ff', color: '#1e40af' }
                              : undefined
                        }
                      >
                        {sug.exactCaseMatched
                          ? t('retrieval.exact')
                          : isExactOrPrefix
                            ? t('retrieval.surfaceTier') + ' ' + t(`retrieval.tier.${sug.exactMatchTier}`)
                            : t('retrieval.advisoryNeighbor')}
                      </span>
                      <span className="tag">
                        {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                          ? `RRF ${sug.rrfScore.toFixed(4)} · ${t('retrieval.localModelLabel')}`
                          : sug.sourceKind === 'local-embeddinggemma2-sts'
                            ? `${t('retrieval.cosineLabel')} ${sug.similarity.toFixed(3)} · ${t('retrieval.localModelLabel')} (STS)`
                            : `${sug.exactCaseMatched ? t('retrieval.exactShort') : `${t('retrieval.lexical')} ${sug.similarity.toFixed(3)}`} · ${t('retrieval.lexicalAdvisory')}`}
                      </span>
                    </div>
                  </div>
                  {sug.definitionText && (
                    <div className="small" style={{ marginTop: '0.2rem' }}>
                      <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                      {sug.definitionText.length > 160
                        ? `${sug.definitionText.slice(0, 160)}…`
                        : sug.definitionText}
                    </div>
                  )}
                  {sug.aliases && sug.aliases.length > 0 && (
                    <div className="muted small" style={{ marginTop: '0.15rem' }}>
                      <strong>{t('lexicon.b03.expressions')}:</strong> {sug.aliases.slice(0, 5).join(', ')}
                    </div>
                  )}
                  <div className="muted small" style={{ marginTop: '0.15rem' }}>
                    {presentRetrievalExplanation(locale, sug)} &middot; <em>{t('inspector.unverified')}</em>
                  </div>
                  {activeOccurrence && (
                    <div className="row-inline" style={{ gap: '0.35rem', marginTop: '0.3rem' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onLinkToExistingConcept(activeOccurrence, sug.conceptId)}
                      >
                        {t('inspector.linkSynonymTarget')} {sug.preferredLabel}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {selectedRanked && (
        <div className="muted small" style={{ borderTop: '1px solid var(--d-border)', paddingTop: '0.5rem' }}>
          <strong>{t('inspector.baselineRanking')}</strong>{' '}
          {selectedRanked.score !== null ? `C-value ${selectedRanked.score.toFixed(2)}` : selectedRanked.rankMode}{' '}
          ({t('inspector.frequency')} {selectedRanked.features.frequency}, {t('inspector.tokens')} {selectedRanked.features.tokenCount})
        </div>
      )}
    </aside>
  );
}
