'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import { PHRASEBANK_LIMITS } from '@/domain/phrasebank';
import { formatLanguageUse, type LibrarySnapshot, type Expression } from '@/domain/schema';
import type { PhrasebankControllerState } from './phrasebank-controller';

/** Presentational boundaries: the parent retains consent, state and controller ownership. */
export function PhrasebankPersistencePanel({
  state, workspaceIsEmpty, durablePersistenceConsent, setDurablePersistenceConsent,
  durableDiscardConfirm, setDurableDiscardConfirm, onSave, onOpen, onStop, onDelete,
}: {
  state: Pick<PhrasebankControllerState, 'persistenceIdentity' | 'durableWorkspaceExists' | 'persistenceBusy' | 'portableBudget' | 'applyingProposal'>;
  workspaceIsEmpty: boolean;
  durablePersistenceConsent: boolean;
  setDurablePersistenceConsent: (value: boolean) => void;
  durableDiscardConfirm: boolean;
  setDurableDiscardConfirm: (value: boolean) => void;
  onSave: () => void;
  onOpen: () => void;
  onStop: () => void;
  onDelete: () => void;
}) {
  const {t}=useUiLocale();
  return (
    <>
      <section className="panel stack-sm" aria-labelledby="phrasebank-persistence-heading" data-testid="phrasebank-local-persistence">
        <h2 id="phrasebank-persistence-heading">{t('pb.persistTitle')}</h2>
        <p className="muted small" style={{ margin: 0 }}>
          {t('pb.persistBody')}
        </p>
        {!state.persistenceIdentity && (
          <label className="checkbox-row small">
            <input
              type="checkbox"
              data-testid="phrasebank-persistence-consent"
              checked={durablePersistenceConsent}
              onChange={(event) => setDurablePersistenceConsent(event.target.checked)}
            />
            {t('pb.localConsent')}
          </label>
        )}
        {state.durableWorkspaceExists && !workspaceIsEmpty && !state.persistenceIdentity && (
          <label className="checkbox-row small">
            <input type="checkbox" checked={durableDiscardConfirm} onChange={(event) => setDurableDiscardConfirm(event.target.checked)} />
            {t('pb.openConsent')}
          </label>
        )}
        <div className="row-inline">
          {!state.persistenceIdentity && (
            <button
              type="button"
              className="btn btn-primary"
              data-testid="save-phrasebank-locally"
              disabled={!durablePersistenceConsent || state.persistenceBusy || !state.portableBudget.portableSaveable}
              onClick={() => void onSave()}
            >
              {t('pb.saveLocal')}
            </button>
          )}
          {state.durableWorkspaceExists && !state.persistenceIdentity && (
            <button
              type="button"
              className="btn"
              data-testid="open-saved-phrasebank"
              disabled={state.persistenceBusy || (!workspaceIsEmpty && !durableDiscardConfirm)}
              onClick={() => void onOpen()}
            >
              {t('pb.openLocal')}
            </button>
          )}
          {state.persistenceIdentity && (
            <>
              <span className="muted small" data-testid="phrasebank-persistence-revision">
                {t('pb.localStatus')} · Rev {state.persistenceIdentity.workspaceRevision}
              </span>
              <button type="button" className="btn" data-testid="stop-phrasebank-local-saving" disabled={state.applyingProposal || state.persistenceBusy} onClick={() => onStop()}>
                {t('pb.stop')}
              </button>
              <button
                type="button"
                className="btn"
                data-testid="delete-saved-phrasebank"
                disabled={state.persistenceBusy}
                onClick={() => {
                  if (window.confirm(t('pb.deleteConfirm'))) {
                    void onDelete();
                  }
                }}
              >
                {t('pb.deleteLocal')}
              </button>
            </>
          )}
        </div>
      </section>
      
      {/* Mandatory unsaved-session warning banner */}
      <div
        className="banner banner-warning"
        role="status"
        data-testid="phrasebank-session-warning"
        style={{ marginBottom: 0 }}
      >
        {state.persistenceIdentity ? (
          <>
            {t('pb.savedWarning')}
          </>
        ) : (
          <>
            {t('pb.sessionWarning')}
          </>
        )}
      </div>
    </>
  );
}

export function PhrasebankMetricsPanel({
  state, workspaceRuleConflictCount, canonicalSnapshot,
}: {
  state: Pick<PhrasebankControllerState, 'workspace' | 'portableBudget'>;
  workspaceRuleConflictCount: number;
  canonicalSnapshot: LibrarySnapshot | null;
}) {
  const {t}=useUiLocale();
  const { workspace } = state;
  return (
    <>
      {/* Metrics strip */}
      <div className="metrics-strip" style={{ marginBottom: 0 }}>
        <div className="metric-chip" data-testid="phrasebank-revision">
          <strong>Rev {workspace.workspaceRevision}</strong>
          <span>{t('pb.metricsWorkspace')}</span>
        </div>
        <div className="metric-chip">
          <strong>
            {workspace.phrases.length} / {PHRASEBANK_LIMITS.maxPhrases}
          </strong>
          <span>{t('pb.metricsPhrases')}</span>
        </div>
        <div className="metric-chip">
          <strong>
            {workspace.variants.length} / {PHRASEBANK_LIMITS.maxVariants}
          </strong>
          <span>{t('pb.metricsVariants')}</span>
        </div>
        <div className="metric-chip">
          <strong>
            {workspace.rules.length} / {PHRASEBANK_LIMITS.maxRules}
          </strong>
          <span>{t('pb.metricsRules')}</span>
        </div>
        <div className="metric-chip">
          <strong>
            {workspace.profiles.length} / {PHRASEBANK_LIMITS.maxProfiles}
          </strong>
          <span>{t('pb.metricsProfiles')}</span>
        </div>
        <div className="metric-chip">
          <strong>{workspaceRuleConflictCount}</strong>
          <span>{t('pb.metricsConflicts')}</span>
        </div>
        <div className="metric-chip">
          <strong>
            {canonicalSnapshot ? `Rev ${canonicalSnapshot.libraryRevision}` : 'Read-only'}
          </strong>
          <span>{t('pb.metricsLibrary')}</span>
        </div>
        <div className="metric-chip" data-testid="phrasebank-portable-budget">
          <strong>
            {state.portableBudget.estimatedChars.toLocaleString('en-US')} /{' '}
            {state.portableBudget.maxPortableChars.toLocaleString('en-US')} chars
          </strong>
          <span>
            {state.portableBudget.portableSaveable
              ? `portable save OK (${state.portableBudget.utilizationPercent}%)`
              : 'exceeds portable cap'}
          </span>
        </div>
      </div>
      
      {(state.portableBudget.approachingLimit || !state.portableBudget.portableSaveable) && (
        <div
          className={state.portableBudget.portableSaveable ? 'banner banner-warning' : 'banner banner-error'}
          role={state.portableBudget.portableSaveable ? 'status' : 'alert'}
          data-testid="phrasebank-portable-limit-warning"
          style={{ marginBottom: 0 }}
        >
          <strong>
            {state.portableBudget.portableSaveable
              ? 'Approaching portable save limit:'
              : 'Portable JSON save limit exceeded (fail-closed):'}
          </strong>{' '}
          In-session state permits up to {PHRASEBANK_LIMITS.maxPhrases.toLocaleString('en-US')}{' '}
          phrases / {PHRASEBANK_LIMITS.maxVariants.toLocaleString('en-US')} variants, whereas
          portable workspace JSON files are capped at{' '}
          {state.portableBudget.maxPortableChars.toLocaleString('en-US')} UTF-16 chars / 2 MiB
          (current estimate: {state.portableBudget.estimatedChars.toLocaleString('en-US')} chars).{' '}
          {state.portableBudget.portableSaveable
            ? 'Save a portable workspace JSON or trim/archive entries before crossing 200,000 chars.'
            : 'Portable JSON saving is blocked to prevent oversized files; CSV/Markdown/TXT presentation export and session clearing remain available.'}
        </div>
      )}
    </>
  );
}

export function PhrasebankProposalPreview({
  state, onApprove, onCancel,
}: {
  state: Pick<PhrasebankControllerState, 'workspace' | 'pendingProposal' | 'applyingProposal'>;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const {t}=useUiLocale();
  const { workspace } = state;
  return (
    <>
      {/* Reviewed Session Change Preview (always visible when a proposal is staged) */}
      {state.pendingProposal && (
        <section
          className="panel stack-sm"
          aria-labelledby="proposal-preview-heading"
          data-testid="phrasebank-proposal-preview"
          style={{ borderColor: 'var(--accent)', borderWidth: '2px' }}
        >
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <p className="status-label">{t('pb.previewLabel')}</p>
              <h2 id="proposal-preview-heading">
                Confirm before applying to session workspace (Rev {workspace.workspaceRevision}{' '}
                &rarr; Rev {workspace.workspaceRevision + 1})
              </h2>
            </div>
            <span className="tag tag-mono">
              SHA-256 {state.pendingProposal.digest.slice(0, 14)}&hellip;
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {state.pendingProposal.sessionOnlyDisclosure}
          </p>
          <ul className="preview-list">
            {state.pendingProposal.previews.map((item) => (
              <li key={item.opId}>
                <span className="tag tag-accent">{item.kind}</span>{' '}
                <span className="muted">{t('pb.before')}</span> {item.beforeSummary} &rarr;{' '}
                <strong>{t('pb.after')}</strong> {item.afterSummary}
              </li>
            ))}
          </ul>
          <div className="row-inline">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="approve-phrasebank-proposal-btn"
              disabled={state.applyingProposal}
              onClick={() => void onApprove()}
            >
              {state.applyingProposal?t('pb.applying'):t('pb.approve')}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="cancel-phrasebank-proposal-btn"
              disabled={state.applyingProposal}
              onClick={() => onCancel()}
            >
              {t('pb.cancelProposal')}
            </button>
          </div>
        </section>
      )}
    </>
  );
}

export function PhrasebankCanonicalLookup({
  canonicalSnapshot, canonicalLookupQuery, setCanonicalLookupQuery, canonicalLookupMatches,
}: {
  canonicalSnapshot: LibrarySnapshot | null;
  canonicalLookupQuery: string;
  setCanonicalLookupQuery: (value: string) => void;
  canonicalLookupMatches: readonly Expression[];
}) {
  const {t}=useUiLocale();
  return (
    <>
      {/* Read-only Canonical Library Lookup */}
      <section className="panel stack-sm" aria-labelledby="canonical-lookup-heading">
        <p className="status-label">READ-ONLY CANONICAL CROSS-REFERENCE</p>
        <h3 id="canonical-lookup-heading">{t('pb.lookup')}</h3>
        <p className="muted small" style={{ margin: 0 }}>
          Inspect existing canonical library expressions read-only (
          {canonicalSnapshot
            ? `${canonicalSnapshot.concepts.length} concepts, ${canonicalSnapshot.expressions.length} expressions`
            : 'unavailable'}
          ). Phrases remain strictly separate from scientific concepts.
        </p>
        <input
          type="text"
          className="input"
          aria-label="Read-only canonical expression lookup"
          placeholder="Exact search canonical expressions..."
          value={canonicalLookupQuery}
          onChange={(event) => setCanonicalLookupQuery(event.target.value)}
        />
        {canonicalLookupQuery.trim().length > 0 && (
          <div className="small">
            {canonicalLookupMatches.length === 0 ? (
              <span className="muted">No exact canonical expressions match.</span>
            ) : (
              <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                {canonicalLookupMatches.map((expr) => (
                  <li key={expr.id}>
                    <strong>{expr.text}</strong>{' '}
                    <span className="mono muted">
                      ({formatLanguageUse(expr.language)}, concept {expr.conceptId})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </>
  );
}
