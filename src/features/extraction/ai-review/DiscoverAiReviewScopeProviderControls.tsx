'use client';

import type {
  AiProviderCapabilityStatus,
  AiProvidersStatusResponse,
} from '@/application/ai-providers';
import {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  type DiscoverAiReviewScopeSelection,
  type DiscoverAiScopeMode,
} from '@/application/discover-ai-review';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';
import type { ReviewObjective } from '@/domain/shared-terminology-review';
import type { HonestProviderStatusBadge } from '@/features/ai-session/ai-session-store';
import type { presentAiScopePreview } from '@/features/extraction/ai-scope-copy';
import {
  presentProviderBadge,
  presentProviderBilling,
  presentProviderSetup,
} from '@/features/ui-locale/ai-connection-copy';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverAiReviewScopeProviderControlsProps {
  readonly scopeMode: DiscoverAiScopeMode;
  readonly excludeAlreadyCovered: boolean;
  readonly maxSelectedCount: number | 'all';
  readonly reviewObjective: ReviewObjective;
  readonly deepReview: boolean;
  readonly requestedPacketCap: 'auto' | number;
  readonly effectiveMaxGroupsPerPacket: number;
  readonly refinementInstruction: string;
  readonly resolvedScope: DiscoverAiReviewScopeSelection;
  readonly activeFilterGroupCount: number;
  readonly currentPageGroupCount: number;
  readonly explicitSelectedGroupCount: number;
  readonly eligibleGroupsCount: number;
  readonly selectedProvider: DiscoverAiProviderId;
  readonly chatgptConnectionMode: '' | 'chatgpt-plan' | 'api-key';
  readonly providerStatus: AiProvidersStatusResponse | null;
  readonly localChatgptPlanReady: boolean;
  readonly localChatgptSelectedModelId: string | null;
  readonly activeProviderMeta: AiProviderCapabilityStatus | undefined;
  readonly activeProviderBadge: HonestProviderStatusBadge;
  readonly scopePreview: ReturnType<typeof presentAiScopePreview>;
  readonly userConsented: boolean;
  readonly isRunningProvider: boolean;
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
  readonly onScopeModeChange: (mode: DiscoverAiScopeMode) => void;
  readonly onExcludeAlreadyCoveredChange: (checked: boolean) => void;
  readonly onMaxSelectedCountChange: (count: number | 'all') => void;
  readonly onReviewObjectiveChange: (objective: ReviewObjective) => void;
  readonly onRequestedPacketCapChange: (cap: 'auto' | number) => void;
  readonly onDeepReviewChange: (checked: boolean) => void;
  readonly onRunLocalReview: () => void;
  readonly onSelectProvider: (provider: DiscoverAiProviderId) => void;
  readonly onChatgptConnectionModeChange: (mode: '' | 'chatgpt-plan' | 'api-key') => void;
  readonly onRefinementInstructionChange: (instruction: string) => void;
  readonly onQuickConsentChange: (checked: boolean) => void;
  readonly onQuickInvokeExternalProvider: () => void;
}

export function DiscoverAiReviewScopeProviderControls({
  scopeMode,
  excludeAlreadyCovered,
  maxSelectedCount,
  reviewObjective,
  deepReview,
  requestedPacketCap,
  effectiveMaxGroupsPerPacket,
  refinementInstruction,
  resolvedScope,
  activeFilterGroupCount,
  currentPageGroupCount,
  explicitSelectedGroupCount,
  eligibleGroupsCount,
  selectedProvider,
  chatgptConnectionMode,
  providerStatus,
  localChatgptPlanReady,
  localChatgptSelectedModelId,
  activeProviderMeta,
  activeProviderBadge,
  scopePreview,
  userConsented,
  isRunningProvider,
  locale,
  t,
  onScopeModeChange,
  onExcludeAlreadyCoveredChange,
  onMaxSelectedCountChange,
  onReviewObjectiveChange,
  onRequestedPacketCapChange,
  onDeepReviewChange,
  onRunLocalReview,
  onSelectProvider,
  onChatgptConnectionModeChange,
  onRefinementInstructionChange,
  onQuickConsentChange,
  onQuickInvokeExternalProvider,
}: DiscoverAiReviewScopeProviderControlsProps) {
  return (
    <div
      className="stack-sm"
      style={{
        padding: '1rem',
        backgroundColor: '#f8faf7',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--d-border)',
      }}
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h4 style={{ margin: 0 }}>{t('aiReview.mode')}</h4>
        <label className="small row-inline" style={{ gap: '0.35rem' }}>
          <span>{t('aiReview.scope')}</span>
          <select
            className="select"
            data-testid="ai-review-scope-mode-select"
            style={{ width: 'auto', padding: '0.2rem 0.45rem', fontSize: '0.78rem' }}
            value={scopeMode}
            onChange={(e) => onScopeModeChange(e.target.value as DiscoverAiScopeMode)}
          >
            <option value="all-eligible">
              {t('aiReview.allEligible')} ({resolvedScope.nonRejectedGroupCount} of{' '}
              {resolvedScope.fullRunGroupCount})
            </option>
            <option value="active-filter">
              {locale === 'tr' ? 'Etkin Filtre' : 'Active Filter'} ({activeFilterGroupCount} of{' '}
              {resolvedScope.fullRunGroupCount})
            </option>
            <option value="current-page">
              {locale === 'tr' ? 'Geçerli Sayfa (ilk 20)' : 'Current Page (first 20)'} (
              {currentPageGroupCount} of {resolvedScope.fullRunGroupCount})
            </option>
            <option value="selected-subset">
              {t('aiReview.subset')} ({explicitSelectedGroupCount} of{' '}
              {resolvedScope.fullRunGroupCount})
            </option>
          </select>
        </label>
      </div>

      {/* G01 Scope Count, Ready-for-AI Exclusion & Objective Controls */}
      <div
        data-testid="ai-review-scope-and-objective-controls"
        className="stack-xs"
        style={{
          padding: '0.65rem 0.75rem',
          backgroundColor: '#ffffff',
          border: '1px solid var(--d-border)',
          borderRadius: '6px',
          fontSize: '0.78rem',
        }}
      >
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
        >
          <label className="row-inline" style={{ gap: '0.35rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              data-testid="ai-review-exclude-covered-checkbox"
              checked={excludeAlreadyCovered}
              onChange={(e) => onExcludeAlreadyCoveredChange(e.target.checked)}
            />
            <span>
              {locale === 'tr'
                ? 'Bu hedef için zaten incelenmiş öğeleri hariç tut (AI için hazır)'
                : 'Exclude items already covered for this objective (Ready for AI)'}
            </span>
          </label>
          {resolvedScope.alreadyCoveredExcludedCount > 0 && (
            <span className="tag">
              {resolvedScope.alreadyCoveredExcludedCount}{' '}
              {locale === 'tr' ? 'zaten kapsandı' : 'already covered'}
            </span>
          )}
        </div>

        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem',
            marginTop: '0.25rem',
          }}
        >
          <label className="row-inline" style={{ gap: '0.35rem' }}>
            <strong>{locale === 'tr' ? 'Gönderilecek öğe sayısı:' : 'Target item count:'}</strong>
            <input
              type="number"
              min={1}
              max={Math.max(1, resolvedScope.readyForAiPoolCount)}
              className="input"
              data-testid="ai-review-count-input"
              style={{ width: '5rem', padding: '0.15rem 0.35rem', fontSize: '0.78rem' }}
              value={
                maxSelectedCount === 'all'
                  ? resolvedScope.readyForAiPoolCount
                  : Math.min(maxSelectedCount, resolvedScope.readyForAiPoolCount)
              }
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (!Number.isFinite(parsed) || parsed <= 0) {
                  onMaxSelectedCountChange(1);
                } else if (parsed >= resolvedScope.readyForAiPoolCount) {
                  onMaxSelectedCountChange('all');
                } else {
                  onMaxSelectedCountChange(parsed);
                }
              }}
            />
          </label>
          <input
            type="range"
            min={1}
            max={Math.max(1, resolvedScope.readyForAiPoolCount)}
            data-testid="ai-review-count-slider"
            aria-label={
              locale === 'tr'
                ? 'Gönderilecek öğe sayısı kaydırıcısı'
                : 'Target item count slider'
            }
            style={{ flex: '1 1 110px' }}
            value={
              maxSelectedCount === 'all'
                ? Math.max(1, resolvedScope.readyForAiPoolCount)
                : Math.min(maxSelectedCount, Math.max(1, resolvedScope.readyForAiPoolCount))
            }
            onChange={(e) => {
              const parsed = Number.parseInt(e.target.value, 10);
              if (parsed >= resolvedScope.readyForAiPoolCount) {
                onMaxSelectedCountChange('all');
              } else {
                onMaxSelectedCountChange(Math.max(1, parsed));
              }
            }}
          />
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.2rem' }}>
          {([1, 5, 20, 100, 200, 500, 'all'] as const).map((preset) => {
            const isActive =
              maxSelectedCount === preset || (preset === 'all' && maxSelectedCount === 'all');
            return (
              <button
                key={String(preset)}
                type="button"
                className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                data-testid={`ai-review-count-preset-${preset}`}
                style={{ padding: '0.1rem 0.45rem', fontSize: '0.72rem' }}
                onClick={() => onMaxSelectedCountChange(preset)}
              >
                {preset === 'all'
                  ? locale === 'tr'
                    ? `Tümü (${resolvedScope.readyForAiPoolCount})`
                    : `All (${resolvedScope.readyForAiPoolCount})`
                  : String(preset)}
              </button>
            );
          })}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: '0.45rem',
            marginTop: '0.35rem',
            paddingTop: '0.35rem',
            borderTop: '1px solid var(--d-border)',
          }}
        >
          <label className="small">
            <strong>{locale === 'tr' ? 'İnceleme Hedefi:' : 'Review Objective:'}</strong>
            <select
              className="select"
              data-testid="ai-review-objective-select"
              value={reviewObjective}
              onChange={(e) => onReviewObjectiveChange(e.target.value as ReviewObjective)}
              style={{ width: '100%', marginTop: '0.15rem', fontSize: '0.76rem' }}
            >
              <option value="fill-missing">
                {locale === 'tr'
                  ? 'Eksik Alanları Doldur (dolu alanları korur)'
                  : 'Fill Missing Fields (never overwrites)'}
              </option>
              <option value="audit-existing">
                {locale === 'tr' ? 'Mevcut Alanları Denetle' : 'Audit Existing Fields'}
              </option>
              <option value="comprehensive">
                {locale === 'tr' ? 'Kapsamlı İnceleme' : 'Comprehensive Review'}
              </option>
              <option value="assessment-only">
                {locale === 'tr' ? 'Yalnızca Uygunluk Değerlendirmesi' : 'Assessment Only'}
              </option>
            </select>
          </label>

          <label className="small">
            <strong>{locale === 'tr' ? 'Paket Başına Grup:' : 'Groups per Packet:'}</strong>
            <select
              className="select"
              data-testid="ai-review-packet-cap-select"
              value={String(requestedPacketCap)}
              onChange={(e) => {
                const val = e.target.value;
                onRequestedPacketCapChange(val === 'auto' ? 'auto' : Number.parseInt(val, 10));
              }}
              style={{ width: '100%', marginTop: '0.15rem', fontSize: '0.76rem' }}
            >
              <option value="auto">
                {locale === 'tr'
                  ? `Otomatik (${effectiveMaxGroupsPerPacket} grup/paket)`
                  : `Auto (${effectiveMaxGroupsPerPacket} groups/packet)`}
              </option>
              <option value={String(DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET)}>
                {locale === 'tr'
                  ? '20 grup/paket (ChatGPT önerilen)'
                  : '20 groups/packet (recommended external)'}
              </option>
              <option value={String(DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP)}>
                {locale === 'tr'
                  ? '1 grup/paket (bağlantı tanılama)'
                  : '1 group/packet (connection diagnostic)'}
              </option>
              <option value={String(DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET)}>
                {locale === 'tr'
                  ? '120 grup/paket (maksimum / çevrimdışı)'
                  : '120 groups/packet (max / offline)'}
              </option>
            </select>
          </label>
        </div>

        <label
          className="row-inline"
          style={{ gap: '0.35rem', marginTop: '0.2rem', cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            data-testid="ai-review-deep-review-checkbox"
            checked={deepReview}
            onChange={(e) => onDeepReviewChange(e.target.checked)}
          />
          <span>
            {locale === 'tr'
              ? 'Derin İnceleme (Deep Review — ayrıntılı tanım ve kanıt gerekçesi)'
              : 'Deep Review (request detailed definitions and bilingual rationale)'}
          </span>
        </label>
      </div>

      <div
        style={{
          padding: '0.75rem',
          backgroundColor: '#ffffff',
          border: '1px solid var(--d-border)',
          borderRadius: '6px',
        }}
      >
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <strong className="small">{t('aiReview.local')}</strong>
          <span className="tag tag-green">{t('aiReview.offline')}</span>
        </div>
        <p className="small muted" style={{ margin: '0.25rem 0 0.6rem' }}>
          {t('aiReview.localBody').replace('{count}', String(eligibleGroupsCount))}
        </p>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-testid="run-local-ai-review-btn"
          onClick={onRunLocalReview}
        >
          {t('aiReview.localRun')} ({eligibleGroupsCount} {t('aiReview.groups')})
        </button>
      </div>

      <div
        style={{
          padding: '0.75rem',
          backgroundColor: '#ffffff',
          border:
            activeProviderBadge.readyForDirectInvocation && selectedProvider !== 'manual-packet'
              ? '1px solid #bfd6c8'
              : '1px solid var(--d-border)',
          borderRadius: '6px',
        }}
        className="stack-sm"
      >
        <label className="small">
          <strong>{t('aiReview.external')}</strong>
          <select
            className="select"
            data-testid="ai-review-provider-select"
            value={selectedProvider}
            onChange={(e) => onSelectProvider(e.target.value as DiscoverAiProviderId)}
            style={{ width: '100%', marginTop: '0.25rem' }}
          >
            <option value="manual-packet">{t('aiReview.manual')}</option>
            <option value="gemini">
              Google Gemini (
              {providerStatus?.providers.gemini.configured
                ? t('aiReview.configured')
                : t('aiReview.notConnected')}
              )
            </option>
            <option value="chatgpt-siwc">
              OpenAI ChatGPT — Responses API (
              {localChatgptPlanReady
                ? locale === 'tr'
                  ? 'plan bağlantısı hazır'
                  : 'plan connection ready'
                : providerStatus?.providers['chatgpt-siwc'].hasServerCredential
                  ? t('aiReview.configured')
                  : t('aiReview.manualAvailable')}
              )
            </option>
            <option value="claude">
              Anthropic Claude API (
              {providerStatus?.providers.claude.configured
                ? t('aiReview.configured')
                : t('aiReview.notConnected')}
              )
            </option>
          </select>
        </label>

        {selectedProvider === 'chatgpt-siwc' && (
          <label className="small" data-testid="chatgpt-connection-mode-control">
            <strong>{locale === 'tr' ? 'ChatGPT erişim yöntemi' : 'ChatGPT access mode'}</strong>
            <select
              className="select"
              value={chatgptConnectionMode}
              onChange={(event) =>
                onChatgptConnectionModeChange(
                  event.target.value as '' | 'chatgpt-plan' | 'api-key',
                )
              }
              style={{ width: '100%', marginTop: '0.25rem' }}
            >
              <option value="">
                {locale === 'tr' ? 'Kullanım biçimini seçin' : 'Choose an access mode'}
              </option>
              {localChatgptPlanReady && localChatgptSelectedModelId && (
                <option value="chatgpt-plan">
                  {locale === 'tr'
                    ? 'ChatGPT planı · yerel SIWC'
                    : 'ChatGPT plan · local SIWC'}
                </option>
              )}
              {activeProviderMeta?.hasServerCredential && (
                <option value="api-key">
                  {locale === 'tr'
                    ? 'OpenAI API anahtarı · API üzerinden ücretlendirilir'
                    : 'OpenAI API key · API billed'}
                </option>
              )}
            </select>
            <span className="small muted">
              {chatgptConnectionMode === 'chatgpt-plan'
                ? locale === 'tr'
                  ? `AI Control Center'da seçilen hesap modeli kullanılacak; başarısızlık API anahtarına yönlendirilmez.`
                  : 'Uses the model selected in AI Control Center; failures never fall back to the API key.'
                : chatgptConnectionMode === 'api-key'
                  ? locale === 'tr'
                    ? 'Bu istek sunucu OpenAI API anahtarını kullanır; ChatGPT plan kotasından ayrıdır.'
                    : 'This request uses the server OpenAI API key; it is separate from ChatGPT plan usage.'
                  : localChatgptPlanReady && !localChatgptSelectedModelId
                    ? locale === 'tr'
                      ? 'Plan modelini önce AI Control Center üzerinden seçip bağlantı testini tamamlayın.'
                      : 'Choose and test a plan model in AI Control Center first.'
                    : locale === 'tr'
                      ? 'İstek gönderilmeden önce erişim yöntemi seçilmelidir.'
                      : 'Select an access mode before sending a request.'}
            </span>
          </label>
        )}

        {activeProviderMeta && (
          <div
            data-testid="ai-provider-capability-note"
            className="small"
            style={{
              padding: '0.5rem 0.65rem',
              borderRadius: '4px',
              backgroundColor: activeProviderBadge.readyForDirectInvocation
                ? '#edf5f0'
                : 'var(--d-warning-surface)',
              border: `1px solid ${
                activeProviderBadge.readyForDirectInvocation ? '#bfd6c8' : '#e6ccb2'
              }`,
              color: activeProviderBadge.readyForDirectInvocation
                ? 'var(--d-primary)'
                : 'var(--d-warning)',
            }}
          >
            <div>
              <strong>{activeProviderMeta.displayName}</strong> &middot;{' '}
              {presentProviderBadge(locale, activeProviderBadge.label)}
            </div>
            <div style={{ marginTop: '0.2rem' }}>
              {presentProviderSetup(locale, activeProviderMeta.setupRequirementNote)}
            </div>
            {activeProviderMeta.lastSuccessfulRequestIso && (
              <div className="mono" style={{ marginTop: '0.2rem', fontSize: '0.72rem' }}>
                {t('ai.lastResponse')} {activeProviderMeta.lastSuccessfulRequestIso}
              </div>
            )}
            <div style={{ marginTop: '0.2rem', fontStyle: 'italic' }}>
              {presentProviderBilling(locale, activeProviderMeta.costOrBillingDisclosure)}
            </div>
          </div>
        )}

        <label className="small">
          <strong>{t('aiReview.instruction')}</strong>
          <input
            type="text"
            className="input"
            data-testid="ai-review-refinement-input"
            placeholder={t('aiReview.focusPlaceholder')}
            value={refinementInstruction}
            onChange={(e) => onRefinementInstructionChange(e.target.value)}
            style={{ width: '100%', marginTop: '0.25rem' }}
          />
        </label>

        {selectedProvider !== 'manual-packet' && (
          <div
            className="stack-xs"
            style={{
              paddingTop: '0.45rem',
              borderTop: '1px solid var(--d-border)',
            }}
          >
            <label
              className="small"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.45rem',
                cursor: scopePreview.planKnown ? 'pointer' : 'not-allowed',
              }}
            >
              <input
                type="checkbox"
                checked={userConsented}
                disabled={!scopePreview.planKnown}
                onChange={(e) => onQuickConsentChange(e.target.checked)}
              />
              <span>
                <strong>{t('aiReview.consentTitle')}</strong> {scopePreview.consent}
              </span>
            </label>
            <div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="quick-invoke-external-ai-provider-btn"
                disabled={isRunningProvider}
                onClick={onQuickInvokeExternalProvider}
              >
                {isRunningProvider ? t('aiReview.request') : scopePreview.send}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
