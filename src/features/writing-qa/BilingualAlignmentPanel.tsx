'use client';

import { useMemo, useState } from 'react';
import { ambiguousAlignmentSegmentIds, proposeAlignment, reviewedQaSegments, segmentDocument, type AlignmentProposal } from '@/application/bilingual-alignment';
import { captureDocumentSession, isDocumentSessionCurrent, type DocumentSessionCapture } from '@/application/document-session-context';
import type { ParsedDocument } from '@/domain/document-input';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import type { QaPairedSegment } from '@/domain/writing-qa';

export function BilingualAlignmentPanel({ onApply }: { onApply(segments: QaPairedSegment[]): void }) {
  const context = useDocumentContext();
  const [sourceText, setSourceText] = useState('');
  const [targetText, setTargetText] = useState('');
  const [proposals, setProposals] = useState<AlignmentProposal[] | null>(null);
  const [sourceParsedDocument, setSourceParsedDocument] = useState<ParsedDocument | null>(null);
  const [targetParsedDocument, setTargetParsedDocument] = useState<ParsedDocument | null>(null);
  const [selectedSession, setSelectedSession] = useState<{ source: DocumentSessionCapture | null; target: DocumentSessionCapture | null }>({ source: null, target: null });
  const source = useMemo(() => segmentDocument(sourceText, 'source', sourceParsedDocument ?? undefined), [sourceText, sourceParsedDocument]);
  const target = useMemo(() => segmentDocument(targetText, 'target', targetParsedDocument ?? undefined), [targetText, targetParsedDocument]);
  const ambiguousIds = useMemo(() => ambiguousAlignmentSegmentIds(proposals ?? []), [proposals]);
  const sourceIsCurrent = !selectedSession.source || isDocumentSessionCurrent(context.source, selectedSession.source);
  const targetIsCurrent = !selectedSession.target || isDocumentSessionCurrent(context.target, selectedSession.target);

  const propose = () => setProposals(proposeAlignment(source, target));
  const update = (id: string, patch: Partial<AlignmentProposal>) => setProposals((items) =>
    (items ?? []).map((item) => item.id === id ? { ...item, ...patch } : item));

  return (
    <section className="panel stack-md" aria-labelledby="alignment-heading" data-testid="bilingual-alignment">
      <div>
        <p className="status-label">SESSION ONLY</p>
        <h3 id="alignment-heading">English–Turkish document alignment</h3>
        <p className="small muted">Paragraph order produces heuristic proposals only. Multi-select segments to correct pairings or group splits and merges. Inspect every source span; review does not certify translation equivalence.</p>
      </div>
      {context.source && <button type="button" className="button button-secondary" onClick={() => { setSourceText(context.source!.parsedDocument.text); setSourceParsedDocument(context.source!.parsedDocument); setSelectedSession((current) => ({ ...current, source: captureDocumentSession(context.source) })); setProposals(null); }}>Use shared source document</button>}
      {context.target && <button type="button" className="button button-secondary" onClick={() => { setTargetText(context.target!.parsedDocument.text); setTargetParsedDocument(context.target!.parsedDocument); setSelectedSession((current) => ({ ...current, target: captureDocumentSession(context.target) })); setProposals(null); }}>Use shared target document</button>}
      <div className="form-grid">
        <label className="field">Source document<textarea data-testid="alignment-source" className="textarea mono" rows={5} value={sourceText} onChange={(event) => { setSourceText(event.target.value); setSourceParsedDocument(null); setSelectedSession((current) => ({ ...current, source: null })); setProposals(null); }} /></label>
        <label className="field">Target document<textarea data-testid="alignment-target" className="textarea mono" rows={5} value={targetText} onChange={(event) => { setTargetText(event.target.value); setTargetParsedDocument(null); setSelectedSession((current) => ({ ...current, target: null })); setProposals(null); }} /></label>
      </div>
      <button type="button" className="button button-primary" disabled={!source.length && !target.length} onClick={propose}>Propose paragraph alignment</button>
      {proposals && <div className="stack-sm">
        {proposals.map((item) => (
          <article className="panel panel-subtle stack-sm" key={item.id} data-testid={`alignment-${item.id}`}>
            <div className="row-inline"><strong>{item.id}</strong><span className="tag">{item.sourceIds.some((id) => ambiguousIds.has(id)) || item.targetIds.some((id) => ambiguousIds.has(id)) ? 'ambiguous' : item.status}</span></div>
            <div className="form-grid">
              <label className="field small">Source segments<select className="select" multiple value={[...item.sourceIds]} onChange={(event) => update(item.id, { sourceIds: Array.from(event.target.selectedOptions, (option) => option.value), status: 'heuristic' })}>{source.map((segment) => <option key={segment.id} value={segment.id}>[{segment.start},{segment.end}) {segment.sectionKind} {segment.text.slice(0, 100)}</option>)}</select></label>
              <label className="field small">Target segments<select className="select" multiple value={[...item.targetIds]} onChange={(event) => update(item.id, { targetIds: Array.from(event.target.selectedOptions, (option) => option.value), status: 'heuristic' })}>{target.map((segment) => <option key={segment.id} value={segment.id}>[{segment.start},{segment.end}) {segment.sectionKind} {segment.text.slice(0, 100)}</option>)}</select></label>
            </div>
            <div className="form-grid"><div className="source-context-box mono">{item.sourceIds.map((id) => source.find((part) => part.id === id)?.text).filter(Boolean).join('\n\n') || 'Unmatched source segment'}</div><div className="source-context-box mono">{item.targetIds.map((id) => target.find((part) => part.id === id)?.text).filter(Boolean).join('\n\n') || 'Unmatched target segment'}</div></div>
            <div className="row-inline">
              <button type="button" className="button button-secondary" disabled={!item.sourceIds.length || !item.targetIds.length} onClick={() => update(item.id, { status: 'reviewed' })}>Review pair</button>
              <button type="button" className="button button-ghost" onClick={() => update(item.id, { status: 'rejected' })}>Reject proposal</button>
            </div>
          </article>
        ))}
        {(!sourceIsCurrent || !targetIsCurrent) && <p className="banner banner-warning" role="alert">A selected document or its library/profile identity changed. Re-select that document before applying these alignments.</p>}
        <button type="button" className="button button-primary" disabled={!sourceIsCurrent || !targetIsCurrent} onClick={() => onApply(reviewedQaSegments(proposals, source, target))}>Use reviewed pairs in bilingual QA ({proposals.filter((item) => item.status === 'reviewed').length})</button>
      </div>}
    </section>
  );
}
