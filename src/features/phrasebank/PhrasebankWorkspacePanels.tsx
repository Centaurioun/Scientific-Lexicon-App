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
              ? t('closure.pb.approaching')
              : t('closure.pb.exceeded')}
          </strong>{' '}
          {t('closure.pb.budget').replace('{phrases}', String(PHRASEBANK_LIMITS.maxPhrases.toLocaleString('en-US'))).replace('{variants}', String(PHRASEBANK_LIMITS.maxVariants.toLocaleString('en-US'))).replace('{limit}', String(state.portableBudget.maxPortableChars.toLocaleString('en-US'))).replace('{estimate}', String(state.portableBudget.estimatedChars.toLocaleString('en-US')))}{' '}
          {state.portableBudget.portableSaveable
            ? t('closure.pb.trim')
            : t('closure.pb.blocked')}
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
                {t('closure.pb.preview').replace('{before}', () => String(workspace.workspaceRevision)).replace('{after}', () => String(workspace.workspaceRevision + 1))}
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
  canonicalSnapshot,
  canonicalLookupQuery,
  setCanonicalLookupQuery,
  canonicalLookupMatches,
  onRefreshLexicon,
  refreshingLexicon = false,
  refreshError = null,
}: {
  canonicalSnapshot: LibrarySnapshot | null;
  canonicalLookupQuery: string;
  setCanonicalLookupQuery: (value: string) => void;
  canonicalLookupMatches: readonly Expression[];
  onRefreshLexicon?: () => void;
  refreshingLexicon?: boolean;
  refreshError?: { readonly detail: string | null } | null;
}) {
  const {t}=useUiLocale();
  return (
    <>
      {/* Read-only Canonical Library Lookup */}
      <section className="panel stack-sm" aria-labelledby="canonical-lookup-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="status-label">{t('closure.pb.lookupLabel')}</p>
            <h3 id="canonical-lookup-heading">{t('pb.lookup')}</h3>
          </div>
          {onRefreshLexicon && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="pb-refresh-lexicon-btn"
              disabled={refreshingLexicon}
              onClick={onRefreshLexicon}
            >
              {refreshingLexicon ? t('lexicon.refreshing') : t('lexicon.refresh')}
            </button>
          )}
        </div>
        {refreshError && (
          <div
            className="banner banner-warning small"
            role="alert"
            data-testid="pb-lexicon-refresh-error"
            style={{ marginBottom: 0 }}
          >
            {canonicalSnapshot
              ? t('lexicon.refreshErrorStale').replace('{rev}', String(canonicalSnapshot.libraryRevision))
              : t('lexicon.refreshErrorUnavailable')}
            {refreshError.detail ? ` (${refreshError.detail})` : ''}
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          {t('closure.pb.lookupBody').replace('{scope}', () => canonicalSnapshot ? t('closure.pb.lookupCounts').replace('{concepts}', String(canonicalSnapshot.concepts.length)).replace('{expressions}', String(canonicalSnapshot.expressions.length)) : t('closure.pb.unavailable'))}
        </p>
        <input
          type="text"
          className="input"
          aria-label={t('closure.pb.lookupAria')}
          placeholder={t('closure.pb.lookupPlaceholder')}
          value={canonicalLookupQuery}
          onChange={(event) => setCanonicalLookupQuery(event.target.value)}
        />
        {canonicalLookupQuery.trim().length > 0 && (
          <div className="small">
            {canonicalLookupMatches.length === 0 ? (
              <span className="muted">{t('closure.pb.lookupEmpty')}</span>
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
