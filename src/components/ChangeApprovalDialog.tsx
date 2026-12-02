'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProposedChange } from '@/domain/changes';

export interface BatchApprovalProgressSummary {
  readonly currentBatch: number;
  readonly totalBatches: number;
  readonly committedBatches: number;
  readonly remainingBatches: number;
}

interface ChangeApprovalDialogProps {
  proposal: ProposedChange | null;
  busy: boolean;
  onApprove: () => void;
  onCancel: () => void;
  partialCoverageWarning?: string | null;
  batchProgress?: BatchApprovalProgressSummary | null;
}

export function ChangeApprovalDialog({
  proposal,
  busy,
  onApprove,
  onCancel,
  partialCoverageWarning = null,
  batchProgress = null,
}: ChangeApprovalDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const approveButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const [partialCoverageConfirmed, setPartialCoverageConfirmed] = useState(false);

  useEffect(() => {
    setPartialCoverageConfirmed(false);
  }, [proposal?.payload.batchId, partialCoverageWarning]);

  useEffect(() => {
    if (proposal && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      approveButtonRef.current?.focus();
    } else if (!proposal && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (target && target.isConnected) {
        target.focus();
      }
    }
  }, [proposal]);

  useEffect(() => {
    if (!proposal) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [proposal, busy, onCancel]);

  if (!proposal) return null;

  const hasRetainOp = proposal.payload.ops.some((op) => op.kind === 'retainDocument');
  const createCount = proposal.payload.ops.filter((op) => op.kind === 'createConcept').length;
  const addExprCount = proposal.payload.ops.filter((op) => op.kind === 'addExpression').length;
  const requiresPartialConfirm = Boolean(partialCoverageWarning);

  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal-panel stack-md"
        role="dialog"
        aria-modal="true"
        aria-labelledby="approval-dialog-title"
      >
        <div>
          <p className="status-label">REVIEW AND SAVE</p>
          <h2 id="approval-dialog-title">Review and approve change</h2>
          <p className="muted small">
            Review the planned changes before saving to your Lexicon in this browser.
          </p>
        </div>

        <div
          className="panel-subtle stack-sm"
          data-testid="approval-human-summary"
          style={{ padding: '0.85rem 1rem' }}
        >
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <span className="small">
              <strong>Where changes will be saved:</strong> Lexicon · this browser (IndexedDB)
            </span>
            <span className="tag tag-accent">
              {proposal.payload.ops.length} planned change
              {proposal.payload.ops.length === 1 ? '' : 's'}
            </span>
          </div>
          {(createCount > 0 || addExprCount > 0) && (
            <div className="small muted">
              Summary: {createCount > 0 ? `${createCount} new concept(s)` : ''}
              {createCount > 0 && addExprCount > 0 ? ' · ' : ''}
              {addExprCount > 0 ? `${addExprCount} linked expression(s)` : ''}
            </div>
          )}
          <div className="small muted">
            {hasRetainOp
              ? 'Includes explicit opt-in local source retention in this browser.'
              : 'Source document not retained. No automatic scientific verification.'}
          </div>
        </div>

        {batchProgress && batchProgress.totalBatches > 1 && (
          <div className="banner banner-info" data-testid="approval-batch-progress">
            <strong>
              Multi-batch approval ({batchProgress.currentBatch} of {batchProgress.totalBatches}):
            </strong>{' '}
            {batchProgress.committedBatches} batch(es) committed · {batchProgress.remainingBatches}{' '}
            remaining after this batch (bounded at &le; 250 operations per atomic commit).
          </div>
        )}

        {partialCoverageWarning && (
          <div className="banner banner-warning stack-sm" role="alert" data-testid="partial-coverage-warning">
            <div>
              <strong>Partial review coverage warning:</strong> {partialCoverageWarning}
            </div>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="partial-coverage-confirm-checkbox"
                checked={partialCoverageConfirmed}
                onChange={(e) => setPartialCoverageConfirmed(e.target.checked)}
              />
              <span>
                I understand this approval covers only the reviewed subset and does not imply full
                document coverage.
              </span>
            </label>
          </div>
        )}

        <div>
          <h3>Proposed operations</h3>
          <ul className="preview-list">
            {proposal.preview.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </div>

        <details className="panel-subtle" open style={{ padding: '0.75rem 0.9rem' }}>
          <summary className="small" style={{ cursor: 'pointer', fontWeight: 600 }}>
            Technical change details
          </summary>
          <div className="metrics-strip" style={{ marginTop: '0.65rem' }}>
            <div className="metric-chip">
              <span>Batch</span>
              <strong>{proposal.payload.batchId.slice(0, 14)}</strong>
            </div>
            <div className="metric-chip">
              <span>Base Rev</span>
              <strong>{proposal.payload.baseLibraryRevision}</strong>
            </div>
            <div className="metric-chip">
              <span>Operations</span>
              <strong>{proposal.payload.ops.length}</strong>
            </div>
          </div>
          <div className="banner banner-info" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
            <strong>SHA-256 Digest:</strong>{' '}
            <span className="mono" style={{ wordBreak: 'break-all' }}>
              {proposal.digest}
            </span>
          </div>
        </details>

        <div className="form-actions">
          <button
            ref={approveButtonRef}
            type="button"
            className="btn btn-primary"
            onClick={onApprove}
            disabled={busy || (requiresPartialConfirm && !partialCoverageConfirmed)}
          >
            {busy ? 'Saving…' : 'Approve and save'}
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
