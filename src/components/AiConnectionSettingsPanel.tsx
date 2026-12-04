'use client';

import React from 'react';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import { describeProviderConnectionBadge } from '@/features/ai-session/ai-session-store';
import { LocalModelInstallCard } from '@/components/LocalModelInstallCard';

export interface AiConnectionSettingsPanelProps {
  readonly compact?: boolean;
  readonly section?: 'all' | 'local' | 'external';
}

export function AiConnectionSettingsPanel({
  compact = false,
  section = 'all',
}: AiConnectionSettingsPanelProps) {
  const {
    callerAccessToken,
    chatgptOauthToken,
    sessionEpoch,
    providerStatus,
    statusChecked,
    statusLoading,
    setCallerAccessToken,
    setChatgptOauthToken,
    clearSessionCredentials,
    refreshProviderStatus,
  } = useAiSession();

  const showLocal = section !== 'external';
  const showExternal = section !== 'local';
  const hasCallerToken = callerAccessToken.trim().length > 0;
  const hasOauthToken = chatgptOauthToken.trim().length > 0;
  const externalProviders = providerStatus
    ? (['gemini', 'chatgpt-siwc', 'claude'] as const).map(
        (id) => providerStatus.providers[id],
      )
    : [];

  return (
    <div
      data-testid="ai-connection-settings-panel"
      style={{
        padding: compact ? '0.85rem' : '1rem',
        backgroundColor: '#f8faf7',
        border: '1px solid var(--d-border)',
        borderRadius: 'var(--radius-sm)',
      }}
      className="stack-sm"
    >
      <div
        className="row-inline"
        style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
      >
        <div>
          <p className="status-label" style={{ margin: 0 }}>
            {section === 'local' ? 'LOCAL ENGINES' : 'SETTINGS / AI ASSISTANCE & SESSION CREDENTIALS'}
          </p>
          <h4 style={{ margin: '0.2rem 0 0.2rem' }}>
            {section === 'local' ? 'Manage local models and index' : section === 'external' ? 'Manage optional external connections' : 'Manage local engines & optional external connections'}
          </h4>
        </div>
        {showExternal && <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="ai-refresh-provider-status-btn"
            disabled={statusLoading}
            onClick={() => void refreshProviderStatus()}
          >
            {statusLoading ? 'Checking status…' : 'Refresh status'}
          </button>
          {(hasCallerToken || hasOauthToken) && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="ai-clear-session-tokens-btn"
              onClick={clearSessionCredentials}
            >
              Clear session credentials
            </button>
          )}
        </div>}
      </div>

      {showExternal && <p className="small muted" style={{ margin: 0 }}>
        Session credentials live only in memory and clear automatically on page reload or credential
        reset (never stored in browser storage, IndexedDB, logs, or exports). Configuration is not
        evidence of live reachability.
      </p>}

      {/* Tier 1 & Tier 2: Local Deterministic Engines & Future Local Embedding Model */}
      {showLocal && <div
        style={{
          display: 'grid',
          gridTemplateColumns: section === 'local' ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '0.6rem',
        }}
      >
        <div
          style={{
            padding: '0.65rem 0.75rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '6px',
            fontSize: '0.8rem',
          }}
        >
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', marginBottom: '0.2rem' }}
          >
            <strong>Local Deterministic Engines</strong>
            <span className="tag tag-green">Local · Available</span>
          </div>
          <div className="muted">
            Discover Local Rule Review, Offline Packet Exchange, and Academic Studio Deterministic
            QA always work offline with zero external transfer.
          </div>
        </div>

        <LocalModelInstallCard />
      </div>}

      {/* Tier 3: External Generative Providers */}
      {showExternal && <>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.6rem',
        }}
      >
        {externalProviders.length === 0 ? (
          <div className="small muted" role="status">{statusLoading || !statusChecked ? 'Checking server provider configuration…' : 'Provider configuration unavailable. Refresh status to retry; no live connection verified.'}</div>
        ) : (
          externalProviders.map((p) => {
            const badge = describeProviderConnectionBadge({
              meta: p,
              callerAccessToken,
              chatgptOauthToken,
            });
            return (
              <div
                key={p.providerId}
                data-testid={`ai-provider-status-card-${p.providerId}`}
                style={{
                  padding: '0.65rem 0.75rem',
                  backgroundColor: '#ffffff',
                  border: '1px solid var(--d-border)',
                  borderRadius: '6px',
                  fontSize: '0.8rem',
                }}
              >
                <div
                  className="row-inline"
                  style={{
                    justifyContent: 'space-between',
                    marginBottom: '0.25rem',
                    gap: '0.35rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <strong>{p.displayName}</strong>
                  <span className={badge.toneClass}>{badge.label}</span>
                </div>
                <div className="muted">{p.setupRequirementNote}</div>
                {p.lastSuccessfulRequestIso && (
                  <div className="mono" style={{ marginTop: '0.25rem', fontSize: '0.72rem' }}>
                    Last verified response: {p.lastSuccessfulRequestIso}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <p className="small muted">External transfer requires a reviewed exact payload and destination, explicit consent and caller authorization at the point of use. No direct Codex connection.</p>

      {!hasCallerToken && (
        <div
          className="banner banner-warning small"
          role="status"
          data-testid="ai-missing-caller-token-banner"
          style={{ margin: 0 }}
        >
          <strong>Session caller access token required for external providers:</strong> Missing
          caller token blocks outbound requests in both Discover and Academic Studio. Researcher
          consent never substitutes for server caller authorization.
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <label className="small" style={{ display: 'block' }}>
          <strong>Session server caller access token (RAM-only, shared):</strong>
          <input
            type="password"
            autoComplete="off"
            className="input"
            data-testid="ai-caller-access-token-input"
            placeholder="Shared token matching server TERMFORGE_AI_ACCESS_TOKEN"
            value={callerAccessToken}
            onChange={(e) => setCallerAccessToken(e.target.value)}
            style={{ width: '100%', marginTop: '0.25rem' }}
          />
        </label>

        <label className="small" style={{ display: 'block' }}>
          <strong>Optional OpenAI SIWC session OAuth token (RAM-only):</strong>
          <input
            type="password"
            autoComplete="off"
            className="input"
            data-testid="ai-chatgpt-oauth-token-input"
            placeholder="Session OAuth access token (when OPENAI_API_KEY is absent)"
            value={chatgptOauthToken}
            onChange={(e) => setChatgptOauthToken(e.target.value)}
            style={{ width: '100%', marginTop: '0.25rem' }}
          />
        </label>
      </div>

      <div className="small muted" data-testid="ai-session-epoch-indicator">
        Credential epoch: <span className="mono">{sessionEpoch}</span> · Editing or clearing
        tokens immediately cancels active external requests and invalidates prior transmission
        consent.
      </div>
      </>}
    </div>
  );
}
