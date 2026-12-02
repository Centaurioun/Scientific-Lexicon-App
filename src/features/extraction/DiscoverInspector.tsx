'use client';

import React, { useMemo, useState } from 'react';
import type { ScientificCandidateAssessment } from '@/application/candidate-quality';
import type { CurationCartItem } from '@/application/curation-cart';
import { evaluateCandidateDuplicatePreflight } from '@/application/library';
import type { ReviewGroup } from '@/application/review-groups';
import {
  retrieveSemanticMatchesForSurface,
  type ScopedSemanticEmbeddingIndex,
} from '@/application/semantic-similarity';
import type { RankedCandidate } from '@/domain/ranking';
import type { LanguageUse, LibrarySnapshot, Occurrence } from '@/domain/schema';

export interface DiscoverInspectorProps {
  selectedGroup: ReviewGroup | null;
  selectedOccurrence: Occurrence | null;
  selectedRanked: RankedCandidate | null;
  qualityAssessment?: ScientificCandidateAssessment;
  sourceText: string;
  snapshot: LibrarySnapshot | null;
  cartItems: readonly CurationCartItem[];
  rejectedOccurrenceIds: ReadonlySet<string>;
  embeddingIndex?: ScopedSemanticEmbeddingIndex;
  onSelectOccurrence: (occurrenceId: string) => void;
  onCreateConcept: (occurrence: Occurrence, homonymOverrideReason?: string) => void;
  onLinkToExistingConcept: (occurrence: Occurrence, targetConceptId?: string) => void;
  onStageCandidate: (occurrence: Occurrence, homonymOverrideReason?: string) => void;
  onRejectOccurrence: (occurrenceId: string) => void;
}

export function DiscoverInspector({
  selectedGroup,
  selectedOccurrence,
  selectedRanked,
  qualityAssessment,
  sourceText,
  snapshot,
  cartItems,
  rejectedOccurrenceIds,
  embeddingIndex,
  onSelectOccurrence,
  onCreateConcept,
  onLinkToExistingConcept,
  onStageCandidate,
  onRejectOccurrence,
}: DiscoverInspectorProps) {
  const [homonymOverrideReason, setHomonymOverrideReason] = useState('');

  const activeOccurrence =
    selectedOccurrence ?? selectedGroup?.occurrences[0] ?? null;
  const activeSurface =
    selectedGroup?.displaySurface ?? activeOccurrence?.surface ?? '';
  const activeLanguage: LanguageUse = /[ğüşıöçĞÜŞİÖÇ]/.test(activeSurface)
    ? { kind: 'language', tag: 'tr' }
    : { kind: 'language', tag: 'en' };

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

  const semanticSuggestions = useMemo(() => {
    if (!snapshot || !activeSurface) return [];
    return retrieveSemanticMatchesForSurface({
      surface: activeSurface,
      groupKey: selectedGroup?.key,
      snapshot,
      embeddingIndex,
      topK: 5,
    });
  }, [snapshot, activeSurface, selectedGroup?.key, embeddingIndex]);

  const isStagedInCart = useMemo(() => {
    if (!activeSurface) return false;
    const norm = activeSurface.trim().toLowerCase();
    return cartItems.some((item) => item.surface.trim().toLowerCase() === norm);
  }, [cartItems, activeSurface]);

  const isRejected = activeOccurrence
    ? rejectedOccurrenceIds.has(activeOccurrence.id)
    : false;

  const contextSnippet = useMemo(() => {
    if (!activeOccurrence || !sourceText) return null;
    const start = Math.max(0, activeOccurrence.start - 80);
    const end = Math.min(sourceText.length, activeOccurrence.end + 80);
    const before = sourceText.slice(start, activeOccurrence.start);
    const exact = sourceText.slice(activeOccurrence.start, activeOccurrence.end);
    const after = sourceText.slice(activeOccurrence.end, end);
    return { before, exact, after };
  }, [activeOccurrence, sourceText]);

  if (!selectedGroup && !activeOccurrence) {
    return (
      <aside
        className="panel stack-sm"
        data-testid="discover-contextual-inspector"
      >
        <p className="status-label">CONTEXTUAL INSPECTOR</p>
        <h3 style={{ margin: 0 }}>Candidate &amp; Occurrence Inspector</h3>
        <p className="muted small" style={{ margin: 0 }}>
          Select a review group or raw occurrence in the center pane to inspect its source span,
          surface variants, scientific priority signals, duplicate preflight checks, and semantic
          Lexicon matches.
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
      <div style={{ borderBottom: '1px solid #e2e8f0', paddingBottom: '0.65rem' }}>
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <h3 style={{ margin: 0, fontSize: '1.05rem', wordBreak: 'break-word' }}>
            {activeSurface}
          </h3>
          <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            {activeMatchingConcepts.length > 0 && (
              <span
                className="tag"
                data-testid="inspector-badge-in-lexicon"
                style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }}
              >
                Already in Lexicon ({activeMatchingConcepts.length})
              </span>
            )}
            {isStagedInCart && (
              <span
                className="tag"
                data-testid="inspector-badge-staged"
                style={{ backgroundColor: '#eff6ff', color: '#1e40af', fontWeight: 600 }}
              >
                Staged in Cart
              </span>
            )}
            {isRejected && (
              <span
                className="tag"
                style={{ backgroundColor: '#fef2f2', color: '#991b1b', fontWeight: 600 }}
              >
                Rejected in Session
              </span>
            )}
          </div>
        </div>

        <div className="muted small" style={{ marginTop: '0.35rem' }}>
          Normalized: <code>{selectedGroup?.normalizedSurface ?? activeSurface}</code>
          {activeOccurrence && (
            <>
              {' '}
              &middot; Span: <code>[{activeOccurrence.start}, {activeOccurrence.end})</code>{' '}
              &middot; State: <code>{activeOccurrence.state}</code>
            </>
          )}
        </div>
      </div>

      {activeOccurrence && (
        <div
          className="stack-sm"
          style={{
            padding: '0.65rem',
            backgroundColor: '#f8fafc',
            borderRadius: '6px',
            border: '1px solid #e2e8f0',
          }}
        >
          <strong className="small" style={{ textTransform: 'uppercase' }}>
            Curation Actions
          </strong>

          {duplicatePreflight && duplicatePreflight.status !== 'clear' && (
            <div
              data-testid="inspector-duplicate-warning"
              className="small"
              style={{
                padding: '0.55rem 0.65rem',
                borderRadius: '4px',
                backgroundColor: '#fffbeb',
                border: '1px solid #fde68a',
                color: '#92400e',
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                {duplicatePreflight.message}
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
                    Link to {m.preferredLabel}
                  </button>
                </div>
              ))}

              <div style={{ marginTop: '0.45rem' }}>
                <input
                  type="text"
                  className="input"
                  aria-label="Inspector homonym override reason"
                  placeholder="Distinct homonym rationale to allow creating new concept..."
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
                ? 'Create Distinct Homonym Concept'
                : 'Create Concept'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onLinkToExistingConcept(activeOccurrence)}
            >
              Link as Synonym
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
              {isStagedInCart ? 'Already Staged' : 'Stage in Cart'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onRejectOccurrence(activeOccurrence.id)}
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {contextSnippet && (
        <div>
          <strong className="small" style={{ textTransform: 'uppercase' }}>
            Source Context Snippet
          </strong>
          <div
            style={{
              marginTop: '0.3rem',
              padding: '0.6rem',
              borderRadius: '4px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            <span>&hellip;{contextSnippet.before}</span>
            <mark
              style={{
                backgroundColor: '#fef08a',
                padding: '0.05rem 0.2rem',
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
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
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
              Scientific Priority Signals
            </strong>
            <span className="tag">
              {qualityAssessment.priorityTier} &middot; {qualityAssessment.category}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.78rem' }}>
            {qualityAssessment.signals.map((sig) => (
              <li key={sig.code} style={{ marginBottom: '0.2rem' }}>
                <strong>{sig.label}:</strong> {sig.explanation}
              </li>
            ))}
          </ul>
        </div>
      )}

      {selectedGroup && (
        <div>
          <strong className="small" style={{ textTransform: 'uppercase' }}>
            Group Variants &amp; Occurrences ({selectedGroup.occurrenceCount})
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
                    borderColor: isCurr ? '#2563eb' : undefined,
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
          backgroundColor: '#f8fafc',
          border: '1px solid #e2e8f0',
        }}
      >
        <strong className="small" style={{ textTransform: 'uppercase' }}>
          Semantic Similarity &amp; Related Lexicon Concepts
        </strong>
        {semanticSuggestions.length === 0 ? (
          <p className="muted small" style={{ margin: '0.3rem 0 0 0' }}>
            No semantically similar concepts above threshold in the active Lexicon.
          </p>
        ) : (
          <div className="stack-sm" style={{ marginTop: '0.4rem' }}>
            {semanticSuggestions.map((sug) => (
              <div
                key={sug.conceptId}
                style={{
                  padding: '0.45rem 0.55rem',
                  borderRadius: '4px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.78rem',
                }}
              >
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', gap: '0.35rem' }}
                >
                  <strong>
                    {sug.preferredLabel}{' '}
                    <span className="muted" style={{ fontWeight: 400 }}>
                      ({sug.domain})
                    </span>
                  </strong>
                  <span className="tag">
                    {(sug.similarity * 100).toFixed(0)}% &middot;{' '}
                    {sug.sourceKind === 'gemini-embedding-2-cosine' ? 'Embedding 2' : 'Lexical'}
                  </span>
                </div>
                <div className="muted small" style={{ marginTop: '0.15rem' }}>
                  {sug.explanation}
                </div>
                {activeOccurrence && (
                  <div className="row-inline" style={{ gap: '0.35rem', marginTop: '0.3rem' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onLinkToExistingConcept(activeOccurrence, sug.conceptId)}
                    >
                      Link as Synonym to {sug.preferredLabel}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedRanked && (
        <div className="muted small" style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.5rem' }}>
          <strong>S1/S2 Baseline Ranking:</strong>{' '}
          {selectedRanked.score !== null ? `C-value ${selectedRanked.score.toFixed(2)}` : selectedRanked.rankMode}{' '}
          (Freq: {selectedRanked.features.frequency}, Tokens: {selectedRanked.features.tokenCount})
        </div>
      )}
    </aside>
  );
}
