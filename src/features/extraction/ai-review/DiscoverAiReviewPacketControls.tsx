'use client';

import type {
  DiscoverAiCoverageSummary,
  DiscoverAiMultiPacketPlan,
} from '@/application/discover-ai-review';
import { DisclosureButton } from '@/components/DisclosureButton';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';
import type { AiReviewLedgerSummary } from '@/features/extraction/ai-review-controller';
import { presentDiscoverReviewNotice } from '@/features/extraction/ai-review-copy';
import type { presentAiScopePreview } from '@/features/extraction/ai-scope-copy';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverAiReviewPacketControlsProps {
  readonly packetPlan: DiscoverAiMultiPacketPlan | null;
  readonly scopePreview: ReturnType<typeof presentAiScopePreview>;
  readonly ledgerSummary: AiReviewLedgerSummary | null;
  readonly coverageSummary: DiscoverAiCoverageSummary;
  readonly selectedProvider: DiscoverAiProviderId;
  readonly userConsented: boolean;
  readonly unknownRetryConsented: boolean;
  readonly isRunningProvider: boolean;
  readonly pausePending: boolean;
  readonly showPacketInspector: boolean;
  readonly packetInspectorId?: string;
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
  readonly onConsentChange: (checked: boolean) => void;
  readonly onInvokeExternalProvider: () => void;
  readonly onPauseAfterCurrentPacket: () => void;
  readonly onRetryFailedPacketsOnly: () => void;
  readonly onContinueRemainingPackets: () => void;
  readonly onCancelRemainingPackets: () => void;
  readonly onDownloadPacketJson: () => void;
  readonly onCopyProviderPrompt: () => void;
  readonly onTogglePacketInspector: () => void;
  readonly onUnknownRetryConsentChange: (checked: boolean) => void;
  readonly onRetryUnknownPacketsConsented: () => void;
}

export function DiscoverAiReviewPacketControls({
  packetPlan,
  scopePreview,
  ledgerSummary,
  coverageSummary,
  selectedProvider,
  userConsented,
  unknownRetryConsented,
  isRunningProvider,
  pausePending,
  showPacketInspector,
  packetInspectorId = 'ai-review-packet-inspector',
  locale,
  t,
  onConsentChange,
  onInvokeExternalProvider,
  onPauseAfterCurrentPacket,
  onRetryFailedPacketsOnly,
  onContinueRemainingPackets,
  onCancelRemainingPackets,
  onDownloadPacketJson,
  onCopyProviderPrompt,
  onTogglePacketInspector,
  onUnknownRetryConsentChange,
  onRetryUnknownPacketsConsented,
}: DiscoverAiReviewPacketControlsProps) {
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
      <h4 style={{ margin: 0 }}>{t('aiReview.before')}</h4>
      <p className="small muted" style={{ margin: 0 }}>
        {t('aiReview.beforeBody')}
      </p>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr',
          gap: '0.4rem',
          fontSize: '0.82rem',
        }}
      >
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            padding: '0.45rem 0.65rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
          }}
        >
          <span>
            <strong>{t('closure.ai.groups')}</strong> {scopePreview.groups}
          </span>
          <span className={scopePreview.planKnown ? 'tag tag-green' : 'tag'}>
            {scopePreview.planKnown ? t('aiReview.included') : t('closure26.ai.unknown')}
          </span>
        </div>
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            padding: '0.45rem 0.65rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
          }}
        >
          <span>
            <strong>{t('closure.ai.lexicon')}</strong> {scopePreview.lexicon}
          </span>
          <span className={scopePreview.contextKnown ? 'tag tag-green' : 'tag'}>
            {scopePreview.contextKnown ? t('aiReview.included') : t('closure26.ai.unknown')}
          </span>
        </div>
        <div
          className="row-inline"
          style={{
            justifyContent: 'space-between',
            padding: '0.45rem 0.65rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
          }}
        >
          <span>
            <strong>{t('aiReview.fullText')}</strong> {t('aiReview.temporary')}
          </span>
          <span className="tag">{t('aiReview.excluded')}</span>
        </div>
      </div>

      {selectedProvider !== 'manual-packet' && (
        <label
          className="small"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.45rem',
            padding: '0.55rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
          }}
        >
          <input
            type="checkbox"
            data-testid="ai-review-consent-checkbox"
            checked={userConsented}
            disabled={!scopePreview.planKnown}
            onChange={(e) => onConsentChange(e.target.checked)}
          />
          <span>
            <strong>{t('aiReview.consentTitle')}</strong> {scopePreview.consent}
          </span>
        </label>
      )}

      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
        {selectedProvider !== 'manual-packet' && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="invoke-external-ai-provider-btn"
            disabled={isRunningProvider}
            onClick={onInvokeExternalProvider}
          >
            {isRunningProvider ? t('aiReview.request') : scopePreview.send}
          </button>
        )}

        {isRunningProvider && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="ai-review-pause-after-packet-btn"
            disabled={pausePending}
            onClick={onPauseAfterCurrentPacket}
          >
            {pausePending
              ? locale === 'tr'
                ? 'Paket sonunda duraklatılıyor…'
                : 'Pausing after current packet…'
              : locale === 'tr'
                ? 'Geçerli paketten sonra duraklat'
                : 'Pause after current packet'}
          </button>
        )}

        {(ledgerSummary?.failedGroups ?? 0) > 0 && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="ai-review-retry-failed-btn"
            disabled={isRunningProvider}
            onClick={onRetryFailedPacketsOnly}
          >
            {t('aiReview.retry')}
          </button>
        )}

        {coverageSummary.pendingCount > 0 &&
          coverageSummary.reviewedCount > 0 &&
          selectedProvider !== 'manual-packet' && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="ai-review-continue-remaining-btn"
              disabled={isRunningProvider}
              onClick={onContinueRemainingPackets}
            >
              {t('aiReview.continue')}
            </button>
          )}

        {(isRunningProvider ||
          (coverageSummary.pendingCount > 0 && coverageSummary.reviewedCount > 0)) && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="ai-review-cancel-remaining-btn"
            onClick={onCancelRemainingPackets}
          >
            {t('aiReview.cancel')}
          </button>
        )}

        <button
          type="button"
          className="btn btn-sm"
          data-testid="export-ai-review-packet-btn"
          onClick={onDownloadPacketJson}
        >
          {t('aiReview.export')}
        </button>

        <button type="button" className="btn btn-sm" onClick={onCopyProviderPrompt}>
          {t('aiReview.copy')}
        </button>

        <DisclosureButton
          expanded={showPacketInspector}
          controlsId={packetInspectorId}
          className="btn btn-sm"
          onClick={onTogglePacketInspector}
        >
          {showPacketInspector ? t('aiReview.hidePacket') : t('aiReview.inspectPacket')}
        </DisclosureButton>
      </div>

      {/* G01 Explicit Re-Consent Control for Uncertain ('unknown') Packets */}
      {(ledgerSummary?.unknownGroups ?? 0) > 0 && (
        <div
          data-testid="ai-review-unknown-retry-box"
          className="stack-xs"
          style={{
            padding: '0.55rem 0.65rem',
            backgroundColor: 'var(--d-warning-surface)',
            border: '1px solid #e6ccb2',
            borderRadius: '4px',
            fontSize: '0.78rem',
          }}
        >
          <label className="row-inline" style={{ gap: '0.45rem', alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              data-testid="ai-review-unknown-retry-consent-checkbox"
              checked={unknownRetryConsented}
              onChange={(e) => onUnknownRetryConsentChange(e.target.checked)}
            />
            <span>
              <strong>
                {locale === 'tr'
                  ? 'Belirsiz (Unknown) paketler için açık yeniden onay:'
                  : 'Explicit re-consent for uncertain (unknown) packets:'}
              </strong>{' '}
              {locale === 'tr'
                ? `${ledgerSummary?.unknownGroups} aday grubunu içeren paket(ler) gönderildikten sonra zaman aşımına uğradı veya bağlantı kesildi. Yeniden göndermenin ek kota tüketebileceğini onaylıyorum.`
                : `Packet(s) covering ${ledgerSummary?.unknownGroups} group(s) timed out or disconnected after dispatch. I confirm re-sending may consume additional provider quota.`}
            </span>
          </label>
          <div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="ai-review-retry-unknown-btn"
              disabled={isRunningProvider || !unknownRetryConsented}
              onClick={onRetryUnknownPacketsConsented}
            >
              {locale === 'tr'
                ? 'Belirsiz (Unknown) Paketleri Yeniden Gönder'
                : 'Retry uncertain (unknown) packets'}
            </button>
          </div>
        </div>
      )}

      {/* Multi-packet status list when > 1 packet or when any packet has failed/unknown/completed */}
      {packetPlan && packetPlan.packets.length > 1 && (
        <div
          data-testid="ai-review-packet-batch-list"
          className="stack-xs"
          style={{ marginTop: '0.35rem' }}
        >
          <strong className="small">
            {t('aiReview.batches').replace('{count}', String(packetPlan.packets.length))}
          </strong>
          {packetPlan.packets.map((pkt) => (
            <div
              key={pkt.packet.packetDigest}
              className="row-inline"
              style={{
                justifyContent: 'space-between',
                padding: '0.35rem 0.6rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
                fontSize: '0.78rem',
              }}
            >
              <span>
                <strong>
                  {t('aiReview.packet')} {pkt.packetIndex}
                </strong>{' '}
                ({pkt.groupCount} {t('aiReview.groups')} &middot;{' '}
                {(pkt.byteLength / 1024).toFixed(1)} KiB)
                {pkt.errorMessage
                  ? ` — ${presentDiscoverReviewNotice(locale, pkt.errorMessage, 'packet')}`
                  : ''}
              </span>
              <span
                className={
                  pkt.status === 'completed'
                    ? 'tag tag-green'
                    : pkt.status === 'failed' || pkt.status === 'unknown'
                      ? 'tag tag-amber'
                      : 'tag'
                }
              >
                {t(`aiReview.packetStatus.${pkt.status}`)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
