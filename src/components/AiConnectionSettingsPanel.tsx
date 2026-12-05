'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import React from 'react';
import { useAiSession } from '@/features/ai-session/AiSessionProvider';
import { describeProviderConnectionBadge } from '@/features/ai-session/ai-session-store';
import { LocalModelInstallCard } from '@/components/LocalModelInstallCard';

const providerBadgeTr:Record<string,string>={"Status unverified":"Durum doğrulanmadı","Local · Available":"Yerel · Kullanılabilir","Configured · Caller auth closed":"Yapılandırıldı · Sunucu yetkisi kapalı","OAuth client only · Session token needed":"Yalnız OAuth istemcisi · Oturum belirteci gerekli","Credential prerequisite missing":"Kimlik bilgisi önkoşulu eksik","Configured · Session caller token required":"Yapılandırıldı · Oturum erişim belirteci gerekli","Configured · Reachable":"Yapılandırıldı · Erişim gözlemlendi","Unreachable · Gateway intercept":"Erişilemiyor · Ağ geçidi engeli","Configured · Reachability unverified":"Yapılandırıldı · Erişim doğrulanmadı"};

export interface AiConnectionSettingsPanelProps {
  readonly compact?: boolean;
  readonly section?: 'all' | 'local' | 'external';
}

export function AiConnectionSettingsPanel({
  compact = false,
  section = 'all',
}: AiConnectionSettingsPanelProps) {
  const {t,locale}=useUiLocale();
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
            {section === 'local' ? t('ai.localLabel') : t('ai.label')}
          </p>
          <h4 style={{ margin: '0.2rem 0 0.2rem' }}>
            {section === 'local' ? t('ai.localTitle') : section === 'external' ? t('ai.externalTitle') : t('ai.allTitle')}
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
            {statusLoading ? t('ai.checking') : t('ai.refresh')}
          </button>
          {(hasCallerToken || hasOauthToken) && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="ai-clear-session-tokens-btn"
              onClick={clearSessionCredentials}
            >
              {t('ai.clear')}
            </button>
          )}
        </div>}
      </div>

      {showExternal && <p className="small muted" style={{ margin: 0 }}>
        {t('ai.credentialsBody')}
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
            <strong>{t('ai.deterministic')}</strong>
            <span className="tag tag-green">{t('ai.available')}</span>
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
          <div className="small muted" role="status">{statusLoading?t('ai.checkingConfig'):!statusChecked?t('ai.notChecked'):t('ai.unavailable')}</div>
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
                  <span className={badge.toneClass}>{locale==='tr'?(providerBadgeTr[badge.label]??t('ai.notChecked')):badge.label}</span>
                </div>
                <dl className="settings-status-list">
                  <dt>{t('ai.configured')}</dt><dd>{p.configured?t('ai.yes'):t('ai.no')}</dd>
                  <dt>{t('ai.callerPresent')}</dt><dd>{hasCallerToken?t('ai.yes'):t('ai.no')}</dd>
                  <dt>{t('ai.auth')}</dt><dd>{t('ai.authBody')}</dd>
                  <dt>{t('ai.reachability')}</dt><dd>{badge.reachability==='reachable'&&p.lastSuccessfulRequestIso?t('ai.observed'):badge.reachability==='unreachable-gateway-intercept'?t('ai.blocked'):t('ai.unverified')}</dd>
                </dl>
                <details><summary>{t('shell.details')}</summary>{p.setupRequirementNote}</details>
                {p.lastSuccessfulRequestIso && (
                  <div className="mono" style={{ marginTop: '0.25rem', fontSize: '0.72rem' }}>
                    {t('ai.lastResponse')} {p.lastSuccessfulRequestIso}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <p className="small muted">{t('ai.transfer')}</p>

      {!hasCallerToken && (
        <div
          className="banner banner-warning small"
          role="status"
          data-testid="ai-missing-caller-token-banner"
          style={{ margin: 0 }}
        >
          {t('ai.missingCaller')}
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
          <strong>{t('ai.caller')}</strong>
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
          <strong>{t('ai.oauth')}</strong>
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
        {t('ai.epochBody')} <details><summary>{t('shell.details')}</summary>Epoch: {sessionEpoch}</details>
      </div>
      </>}
    </div>
  );
}
