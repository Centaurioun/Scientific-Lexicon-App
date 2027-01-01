'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentAiPartialCoverageWarning } from '@/features/extraction/ai-scope-copy';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  const {t,locale}=useUiLocale();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const lastBatch = useRef<string | null>(null);
  const [partialCoverageConfirmed, setPartialCoverageConfirmed] = useState(false);

  // A click starts an asynchronous transaction. Warn on reload until it settles.
  useLayoutEffect(() => {
    if (!busy) return;
    const warnDuringWrite = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnDuringWrite);
    return () => window.removeEventListener('beforeunload', warnDuringWrite);
  }, [busy]);

  useEffect(() => {
    setPartialCoverageConfirmed(false);
  }, [proposal?.payload.batchId, partialCoverageWarning]);

  useLayoutEffect(() => {
    const batch = proposal?.payload.batchId ?? null;
    if (batch === lastBatch.current) return;
    if (batch) {
      if (!lastBatch.current) {
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      // Reading starts at the summary. A repeated Enter must not approve a new batch.
      dialogRef.current?.scrollTo(0, 0);
      titleRef.current?.focus({ preventScroll: true });
    } else {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (target?.isConnected) target.focus();
    }
    lastBatch.current = batch;
  }, [proposal?.payload.batchId]);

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
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(element=>element.getClientRects().length>0 && !element.closest('[inert]'));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === titleRef.current || active === first || !dialogRef.current.contains(active)) {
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
  // Mixed or destructive operations keep the complete canonical preview up front.
  const termsOnly = createCount > 0 && createCount === proposal.payload.ops.length;
  const canonicalPreview = (
    <ul className="preview-list">
      {proposal.preview.map((line, index) => <li key={index}>{line}</li>)}
    </ul>
  );
  const requiresPartialConfirm = Boolean(partialCoverageWarning);

  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal-panel stack-md"
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby="approval-dialog-title"
      >
        <div>
          <p className="status-label">{t('approval.label')}</p>
          <h2 ref={titleRef} tabIndex={-1} id="approval-dialog-title">{t('approval.title')}</h2>
          <p className="muted small">
            {t('approval.body')}
          </p>
        </div>

        <div
          className="panel-subtle stack-sm"
          data-testid="approval-human-summary"
          style={{ padding: '0.85rem 1rem' }}
        >
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <span className="small">
              <strong>{t('approval.destination')}</strong> {t('approval.location')}
            </span>
            <span className="tag tag-accent">
              {proposal.payload.ops.length} {locale==='tr'?'planlanan değişiklik':proposal.payload.ops.length===1?'planned change':'planned changes'}
            </span>
          </div>
          {(createCount > 0 || addExprCount > 0) && (
            <div className="small muted">
              {t('approval.summary')} {createCount > 0 ? createCount+' '+t('approval.newConcepts') : ''}
              {createCount > 0 && addExprCount > 0 ? ' · ' : ''}
              {addExprCount>0?addExprCount+' '+t('approval.linked'):''}
            </div>
          )}
          <div className="small muted">
            {hasRetainOp
              ? t('approval.retained')
              : t('approval.notRetained')}
          </div>
        </div>

        {batchProgress && batchProgress.totalBatches > 1 && (
          <div className="banner banner-info" data-testid="approval-batch-progress">
            <strong>
              {locale==='tr'?`Çok gruplu onay (${batchProgress.totalBatches} gruptan ${batchProgress.currentBatch}.):`:`Multi-batch approval (${batchProgress.currentBatch} of ${batchProgress.totalBatches}):`}
            </strong>{' '}
            {locale==='tr'?`${batchProgress.committedBatches} grup kaydedildi · Bu gruptan sonra ${batchProgress.remainingBatches} grup kalır (her atomik kayıt için en fazla 250 işlem).`:`${batchProgress.committedBatches} batch(es) committed · ${batchProgress.remainingBatches} remaining after this batch (bounded at ≤ 250 operations per atomic commit).`}
          </div>
        )}

        {partialCoverageWarning && (
          <div className="banner banner-warning stack-sm" role="alert" data-testid="partial-coverage-warning">
            <div>
              <strong>{t('approval.partialWarning')}</strong> {presentAiPartialCoverageWarning(locale, partialCoverageWarning)}
            </div>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="partial-coverage-confirm-checkbox"
                checked={partialCoverageConfirmed}
                onChange={(e) => setPartialCoverageConfirmed(e.target.checked)}
              />
              <span>
                {t('approval.partialConsent')}
              </span>
            </label>
          </div>
        )}

        <div>
          <h3>{termsOnly ? (locale === 'tr' ? 'Eklenecek terimler' : 'Terms to add') : t('approval.operations')}</h3>
          {termsOnly ? (
            <ol className="approval-terms">
              {proposal.payload.ops.map(op => {
                if (op.kind !== 'createConcept') return null;
                const { text, language, role } = op.firstExpression;
                const tag = language.kind === 'language' ? language.tag : language.kind;
                return (
                  <li key={op.opId} data-testid="approval-term">
                    <strong><bdi>{text}</bdi></strong>
                    <span className="small muted">{t(`editor.lang.${tag}`)} · {t(`termRole.${role}`)}</span>
                  </li>
                );
              })}
            </ol>
          ) : canonicalPreview}
        </div>

        <details className="panel-subtle" style={{ padding: '0.75rem 0.9rem' }}>
          <summary className="small" style={{ cursor: 'pointer', fontWeight: 600 }}>
            {t('approval.details')}
          </summary>
          {termsOnly && canonicalPreview}
          <div className="metrics-strip" style={{ marginTop: '0.65rem' }}>
            <div className="metric-chip">
              <span>{t('approval.batch')}</span>
              <strong>{proposal.payload.batchId.slice(0, 14)}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('approval.base')}</span>
              <strong>{proposal.payload.baseLibraryRevision}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('approval.operationCount')}</span>
              <strong>{proposal.payload.ops.length}</strong>
            </div>
          </div>
          <div className="banner banner-info" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
            <strong>{t('approval.digest')}</strong>{' '}
            <span className="mono" style={{ wordBreak: 'break-all' }}>
              {proposal.digest}
            </span>
          </div>
        </details>

        <div className="form-actions approval-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onApprove}
            disabled={busy || (requiresPartialConfirm && !partialCoverageConfirmed)}
          >
            {busy?t('approval.saving'):t('approval.approve')}
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            {t('approval.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
