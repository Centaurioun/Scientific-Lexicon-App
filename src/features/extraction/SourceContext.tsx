'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatCandidateReason,
  type CandidateEvidence,
} from '@/domain/candidate-evidence';
import type { DictionaryPackSuggestion } from '@/domain/dictionary-pack';
import type { ParsedDocument } from '@/domain/document-input';
import type { Occurrence } from '@/domain/schema';
import {
  buildSegmentPages,
  DEFAULT_SOURCE_CONTEXT_MAX_CHARS,
  DEFAULT_SOURCE_CONTEXT_MAX_SEGMENTS,
  findSegmentPageForOccurrence,
} from './pagination';

interface SourceContextProps {
  text: string;
  occurrences: readonly Occurrence[];
  selectedOccurrenceId: string | null;
  parsedDocument?: ParsedDocument;
  evidenceBySpan?: ReadonlyMap<string, CandidateEvidence>;
  packSuggestionsBySpan?: ReadonlyMap<string, DictionaryPackSuggestion[]>;
  onSelectOccurrence: (occurrenceId: string) => void;
  readingMode?: boolean;
}

interface TextSegment {
  key: string;
  text: string;
  occurrence: Occurrence | null;
  occurrenceId: string | null;
  start: number;
  end: number;
}

/**
 * Segments source text into non-overlapping clickable display slices in O(N) time
 * while prioritizing the currently selected occurrence (even when nested inside a
 * longer candidate span). Relies on occurrences sorted by start asc, longer span first.
 * Never mutates source text or drops any characters.
 */
function buildDisplaySegments(
  text: string,
  occurrences: readonly Occurrence[],
  selectedId: string | null,
): TextSegment[] {
  if (occurrences.length === 0) {
    return [
      {
        key: 'plain-0',
        text,
        occurrence: null,
        occurrenceId: null,
        start: 0,
        end: text.length,
      },
    ];
  }

  const selected = selectedId ? occurrences.find((o) => o.id === selectedId) ?? null : null;
  const chosen: Occurrence[] = [];
  let lastEnd = -1;
  let insertedSelected = false;

  // Single O(N) sweep: occurrences are sorted by start asc, length desc.
  for (const occ of occurrences) {
    if (selected) {
      if (occ.id === selected.id) continue;
      // Skip any occurrence overlapping the prioritized selected span
      if (occ.start < selected.end && occ.end > selected.start) continue;
      // Insert selected span in sorted order once we pass its start
      if (!insertedSelected && occ.start >= selected.end) {
        chosen.push(selected);
        insertedSelected = true;
        if (selected.end > lastEnd) {
          lastEnd = selected.end;
        }
      }
    }

    if (occ.start >= lastEnd) {
      chosen.push(occ);
      lastEnd = occ.end;
    }
  }

  if (selected && !insertedSelected) {
    chosen.push(selected);
  }

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const occ of chosen) {
    if (occ.start > cursor) {
      segments.push({
        key: `plain-${cursor}`,
        text: text.slice(cursor, occ.start),
        occurrence: null,
        occurrenceId: null,
        start: cursor,
        end: occ.start,
      });
    }
    segments.push({
      key: occ.id,
      text: text.slice(occ.start, occ.end),
      occurrence: occ,
      occurrenceId: occ.id,
      start: occ.start,
      end: occ.end,
    });
    cursor = occ.end;
  }

  if (cursor < text.length) {
    segments.push({
      key: `plain-${cursor}`,
      text: text.slice(cursor),
      occurrence: null,
      occurrenceId: null,
      start: cursor,
      end: text.length,
    });
  }

  return segments;
}

function classForState(state: Occurrence['state'], isActive: boolean): string {
  const base =
    state === 'known-form'
      ? 'occ-mark occ-known'
      : state === 'ambiguous' || state === 'possible-new-form'
        ? 'occ-mark occ-ambiguous'
        : 'occ-mark occ-new';
  return isActive ? `${base} occ-active` : base;
}

export const SourceContext = memo(function SourceContext({
  text,
  occurrences,
  selectedOccurrenceId,
  parsedDocument,
  evidenceBySpan,
  packSuggestionsBySpan,
  onSelectOccurrence,
  readingMode = false,
}: SourceContextProps) {
  const segments = useMemo(
    () => buildDisplaySegments(text, occurrences, selectedOccurrenceId),
    [text, occurrences, selectedOccurrenceId],
  );
  const pages = useMemo(
    () =>
      buildSegmentPages(
        segments,
        DEFAULT_SOURCE_CONTEXT_MAX_SEGMENTS,
        DEFAULT_SOURCE_CONTEXT_MAX_CHARS,
      ),
    [segments],
  );
  const activeIndex = useMemo(
    () => (selectedOccurrenceId ? occurrences.findIndex((o) => o.id === selectedOccurrenceId) : -1),
    [occurrences, selectedOccurrenceId],
  );
  const active = activeIndex >= 0 ? occurrences[activeIndex] ?? null : null;

  const [chunkPage, setChunkPage] = useState(1);
  const prevSelectedRef = useRef<string | null>(selectedOccurrenceId);

  useEffect(() => {
    setChunkPage(1);
  }, [text]);

  useEffect(() => {
    if (!selectedOccurrenceId || selectedOccurrenceId === prevSelectedRef.current) {
      prevSelectedRef.current = selectedOccurrenceId;
      return;
    }
    prevSelectedRef.current = selectedOccurrenceId;
    if (active) {
      setChunkPage(findSegmentPageForOccurrence(pages, active));
    }
  }, [selectedOccurrenceId, active, pages]);

  const safeChunkPage = Math.min(pages.length, Math.max(1, chunkPage));
  const currentChunk = pages[safeChunkPage - 1] ?? pages[0]!;
  const activePageNumber = active ? findSegmentPageForOccurrence(pages, active) : null;

  const activeKey = active ? `${active.start}:${active.end}` : null;
  const activeEvidence = activeKey ? evidenceBySpan?.get(activeKey) : undefined;
  const activePackSuggestions = activeKey ? packSuggestionsBySpan?.get(activeKey) ?? [] : [];

  const handleStepOccurrence = (delta: -1 | 1) => {
    if (occurrences.length === 0) return;
    if (activeIndex < 0) {
      onSelectOccurrence(occurrences[0]!.id);
      return;
    }
    const nextIdx = (activeIndex + delta + occurrences.length) % occurrences.length;
    onSelectOccurrence(occurrences[nextIdx]!.id);
  };

  const handleJumpToSection = (startOffset: number) => {
    const targetOcc = occurrences.find((o) => o.start >= startOffset);
    if (targetOcc) {
      onSelectOccurrence(targetOcc.id);
      return;
    }
    const pageIdx = pages.findIndex(
      (p) => startOffset >= p.startOffset && startOffset <= p.endOffset,
    );
    if (pageIdx >= 0) {
      setChunkPage(pageIdx + 1);
    }
  };

  return (
    <section className="panel sticky-panel stack-md" aria-labelledby="source-context-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">
            {readingMode ? 'READING PASSAGE (TEMPORARY SESSION)' : 'SOURCE CONTEXT'}
          </p>
          <h2 id="source-context-heading">
            {readingMode ? 'Manuscript reading view' : 'Annotated source text'}
          </h2>
        </div>
        <div className="row-inline small">
          <span className="tag tag-indigo" title="Known form in Lexicon">
            known-form
          </span>
          <span className="tag tag-accent" title="New candidate">
            new-candidate
          </span>
          <span className="tag tag-amber" title="Ambiguous or possible variant">
            ambiguous / possible
          </span>
        </div>
      </div>

      <div
        className="row-between"
        style={{
          flexWrap: 'wrap',
          gap: '0.45rem',
          padding: '0.45rem 0.65rem',
          background: 'var(--d-bg)',
          border: '1px solid var(--d-border)',
          borderRadius: '0.5rem',
        }}
      >
        <div className="row-inline small" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
          {parsedDocument && parsedDocument.sections.length > 0 && (
            <select
              aria-label="Jump to document section"
              className="select"
              style={{ width: 'auto', minHeight: '2rem', padding: '0.2rem 0.5rem', fontSize: '0.78rem' }}
              defaultValue=""
              onChange={(e) => {
                const offset = Number(e.target.value);
                if (!Number.isNaN(offset)) handleJumpToSection(offset);
              }}
            >
              <option value="" disabled>
                Jump to section ({parsedDocument.sections.length})…
              </option>
              {parsedDocument.sections.map((sec, idx) => (
                <option key={`${sec.kind}-${sec.start}-${idx}`} value={sec.start}>
                  {sec.label ?? `${sec.kind.charAt(0).toUpperCase()}${sec.kind.slice(1)} ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          {parsedDocument && (
            <>
              <span className="tag tag-mono">Format: {parsedDocument.format}</span>
              <span className="tag tag-mono">Parser: {parsedDocument.parserVersion}</span>
              <span className="tag tag-mono">Sections: {parsedDocument.sections.length}</span>
              <span className="tag tag-mono">
                Excluded ranges: {parsedDocument.excludedRanges.length}
              </span>
            </>
          )}
        </div>

        {occurrences.length > 0 && (
          <div className="row-inline" style={{ gap: '0.35rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="source-prev-occurrence-btn"
              onClick={() => handleStepOccurrence(-1)}
            >
              Previous occurrence
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="source-next-occurrence-btn"
              onClick={() => handleStepOccurrence(1)}
            >
              Next occurrence
            </button>
          </div>
        )}
      </div>

      {parsedDocument && parsedDocument.warnings.length > 0 && (
        <div className="banner banner-warning" role="status" style={{ marginBottom: 0 }}>
          <strong>Parser warnings ({parsedDocument.warnings.length}):</strong>
          <ul style={{ margin: '0.35rem 0 0 1.2rem', padding: 0 }}>
            {parsedDocument.warnings.map((warning, idx) => (
              <li key={idx} className="small">
                {warning}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pages.length > 1 && (
        <nav
          className="row-inline"
          aria-label="Annotated source text windows"
          data-testid="source-context-pagination"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.45rem',
            padding: '0.4rem 0.65rem',
            background: 'var(--paper)',
            border: '1px solid var(--line)',
            borderRadius: '0.5rem',
          }}
        >
          <span className="small muted mono">
            Window {safeChunkPage} / {pages.length} · UTF-16 [{currentChunk.startOffset.toLocaleString('en-US')},{' '}
            {currentChunk.endOffset.toLocaleString('en-US')}) of {text.length.toLocaleString('en-US')}
          </span>
          <div className="row-inline" style={{ gap: '0.3rem' }}>
            {activePageNumber !== null && activePageNumber !== safeChunkPage && (
              <button
                type="button"
                className="btn btn-sm btn-subtle"
                onClick={() => setChunkPage(activePageNumber)}
              >
                Jump to selected
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={safeChunkPage <= 1}
              onClick={() => setChunkPage((p) => Math.max(1, p - 1))}
            >
              Prev window
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safeChunkPage >= pages.length}
              onClick={() => setChunkPage((p) => Math.min(pages.length, p + 1))}
            >
              Next window
            </button>
          </div>
        </nav>
      )}

      <div
        className={readingMode ? 'source-context-box reading-passage' : 'source-context-box'}
        data-testid="source-context"
        style={
          readingMode
            ? { maxHeight: '36rem', padding: '1.25rem 1.4rem', background: 'var(--d-surface)' }
            : undefined
        }
      >
        {currentChunk.segments.map((seg) =>
          seg.occurrence ? (
            <button
              key={seg.key}
              type="button"
              className={classForState(
                seg.occurrence.state,
                seg.occurrence.id === selectedOccurrenceId,
              )}
              onClick={() => onSelectOccurrence(seg.occurrence!.id)}
              title={`${seg.occurrence.state} [${seg.occurrence.start}, ${seg.occurrence.end})`}
            >
              {seg.text}
            </button>
          ) : (
            <span key={seg.key}>{seg.text}</span>
          ),
        )}
      </div>

      {active && (
        <div className="banner banner-info" style={{ marginBottom: 0 }}>
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <div>
              <strong>Selected occurrence:</strong> <span className="mono">{active.surface}</span>{' '}
              <span className="tag tag-mono">
                UTF-16 [{active.start}, {active.end})
              </span>{' '}
              <span className="tag">{active.state}</span>
            </div>
            <div className="small muted">
              Concepts: {active.conceptIds.length} · Expressions: {active.expressionIds.length}
            </div>
          </div>
          <div className="small" style={{ marginTop: '0.45rem' }}>
            Context snippet:{' '}
            <span className="mono">
              …{text.slice(Math.max(0, active.start - 45), active.start)}[
              <strong>{active.surface}</strong>]
              {text.slice(active.end, Math.min(text.length, active.end + 45))}…
            </span>
          </div>
          {activeEvidence && (
            <div className="small" style={{ marginTop: '0.4rem' }}>
              <strong>Evidence ({activeEvidence.grammarVersion}):</strong>{' '}
              {activeEvidence.reasons.map(formatCandidateReason).join(', ')}
              {activeEvidence.posPattern ? ` · POS: ${activeEvidence.posPattern}` : ''}
            </div>
          )}
          {activeEvidence?.abbreviationHypothesis && (
            <div className="small" style={{ marginTop: '0.3rem' }}>
              <strong>Acronym hypothesis (not canonical):</strong>{' '}
              <span className="mono">{activeEvidence.abbreviationHypothesis.longForm}</span> ↔{' '}
              <span className="mono">{activeEvidence.abbreviationHypothesis.acronym}</span>
            </div>
          )}
          {activePackSuggestions.length > 0 && (
            <div className="small" style={{ marginTop: '0.3rem' }}>
              <strong>Local pack suggestion (unverified):</strong>{' '}
              {activePackSuggestions
                .map(
                  (s) =>
                    `${s.packName} (${s.authority}, ${s.release}, ${s.license}) [${s.entries.map((e) => e.externalId ?? e.id).join(', ')}]`,
                )
                .join(' · ')}
            </div>
          )}
        </div>
      )}
    </section>
  );
});
