'use client';

import { useMemo, useState } from 'react';
import {
  ambiguousAlignmentSegmentIds,
  proposeAlignment,
  reviewedQaSegments,
  segmentDocument,
  type AlignmentProposal,
} from '@/application/bilingual-alignment';
import {
  captureDocumentSession,
  isDocumentSessionCurrent,
  type DocumentSessionCapture,
} from '@/application/document-session-context';
import type { ParsedDocument } from '@/domain/document-input';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import type { QaPairedSegment } from '@/domain/writing-qa';

export function BilingualAlignmentPanel({
  onApply,
}: {
  onApply(segments: QaPairedSegment[]): void;
}) {
  const context = useDocumentContext();
  const [sourceText, setSourceText] = useState('');
  const [targetText, setTargetText] = useState('');
  const [proposals, setProposals] = useState<AlignmentProposal[] | null>(null);
  const [sourceParsedDocument, setSourceParsedDocument] = useState<ParsedDocument | null>(null);
  const [targetParsedDocument, setTargetParsedDocument] = useState<ParsedDocument | null>(null);
  const [selectedSession, setSelectedSession] = useState<{
    source: DocumentSessionCapture | null;
    target: DocumentSessionCapture | null;
  }>({ source: null, target: null });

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

  const propose = () => setProposals(proposeAlignment(source, target));
  const update = (id: string, patch: Partial<AlignmentProposal>) =>
    setProposals((items) =>
      (items ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item)),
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
    () => (proposals ? reviewedQaSegments(proposals, source, target) : []),
    [proposals, source, target],
  );

  return (
    <section
      className="panel stack-md"
      aria-labelledby="alignment-heading"
      data-testid="bilingual-alignment"
    >
      <div>
        <p className="status-label">ACADEMIC STUDIO / EN–TR ALIGNMENT · SESSION ONLY</p>
        <h3 id="alignment-heading">English–Turkish document alignment</h3>
        <p className="small muted">
          Paragraph order produces heuristic proposals only. Review and confirm valid pairs or
          reject mismatches before running bilingual QA. Only reviewed, non-ambiguous pairs are
          passed into bilingual checks; alignment never certifies translation equivalence.
        </p>
      </div>

      {(context.source || context.target) && (
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          {context.source && (
            <button
              type="button"
              className="button button-secondary btn btn-sm"
              onClick={() => {
                setSourceText(context.source!.parsedDocument.text);
                setSourceParsedDocument(context.source!.parsedDocument);
                setSelectedSession((current) => ({
                  ...current,
                  source: captureDocumentSession(context.source),
                }));
                setProposals(null);
              }}
            >
              Use shared source document
            </button>
          )}
          {context.target && (
            <button
              type="button"
              className="button button-secondary btn btn-sm"
              onClick={() => {
                setTargetText(context.target!.parsedDocument.text);
                setTargetParsedDocument(context.target!.parsedDocument);
                setSelectedSession((current) => ({
                  ...current,
                  target: captureDocumentSession(context.target),
                }));
                setProposals(null);
              }}
            >
              Use shared target document
            </button>
          )}
        </div>
      )}

      <div className="form-grid">
        <label className="field">
          Source document
          <textarea
            data-testid="alignment-source"
            className="textarea mono"
            rows={5}
            value={sourceText}
            onChange={(event) => {
              setSourceText(event.target.value);
              setSourceParsedDocument(null);
              setSelectedSession((current) => ({ ...current, source: null }));
              setProposals(null);
            }}
          />
        </label>
        <label className="field">
          Target document
          <textarea
            data-testid="alignment-target"
            className="textarea mono"
            rows={5}
            value={targetText}
            onChange={(event) => {
              setTargetText(event.target.value);
              setTargetParsedDocument(null);
              setSelectedSession((current) => ({ ...current, target: null }));
              setProposals(null);
            }}
          />
        </label>
      </div>

      <button
        type="button"
        className="button button-primary btn btn-primary"
        disabled={!source.length && !target.length}
        onClick={propose}
      >
        Propose paragraph alignment
      </button>

      {proposals && reviewStats && (
        <div className="stack-sm">
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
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
                      {statusLabel}
                    </span>
                  </div>
                  <span className="small muted">
                    {statusLabel === 'reviewed'
                      ? 'Confirmed for bilingual QA'
                      : statusLabel === 'rejected'
                        ? 'Excluded from bilingual QA'
                        : statusLabel === 'ambiguous'
                          ? 'Resolve duplicate segment assignment first'
                          : 'Inspect pair before confirming'}
                  </span>
                </div>

                <div className="form-grid">
                  <label className="field small">
                    Source segments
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
                    Target segments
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
                  <div className="source-context-box reading-passage">
                    {item.sourceIds
                      .map((id) => source.find((part) => part.id === id)?.text)
                      .filter(Boolean)
                      .join('\n\n') || 'Unmatched source segment'}
                  </div>
                  <div className="source-context-box reading-passage">
                    {item.targetIds
                      .map((id) => target.find((part) => part.id === id)?.text)
                      .filter(Boolean)
                      .join('\n\n') || 'Unmatched target segment'}
                  </div>
                </div>

                <div className="row-inline">
                  <button
                    type="button"
                    className="button button-secondary btn btn-sm btn-primary"
                    disabled={!item.sourceIds.length || !item.targetIds.length || isAmbiguous}
                    onClick={() => update(item.id, { status: 'reviewed' })}
                  >
                    Review pair
                  </button>
                  <button
                    type="button"
                    className="button button-ghost btn btn-sm"
                    onClick={() => update(item.id, { status: 'rejected' })}
                  >
                    Reject proposal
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
            onClick={() => onApply(usableQaSegments)}
          >
            Use reviewed pairs in bilingual QA ({usableQaSegments.length})
          </button>
        </div>
      )}
    </section>
  );
}
