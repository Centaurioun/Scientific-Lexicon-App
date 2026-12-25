import { StatusBanner } from '@/components/StatusBanner';
import type { SourceEvidenceLookupResult } from '@/adapters/sources/synthetic-source-adapter';
import type { ReviewTaskPacketV1 } from '@/domain/review-exchange';
import { formatLanguageUse } from '@/domain/schema';
import type { SourceRegistryEntry } from '@/domain/source-registry';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface EnrichmentEvidenceExchangeViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly sourceRegistry: readonly SourceRegistryEntry[];
  readonly selectedSourceId: string;
  readonly selectedRegistryEntry: SourceRegistryEntry;
  readonly onSelectedSourceIdChange: (sourceId: string) => void;
  readonly sourceLookupDisabled: boolean;
  readonly onLookupSyntheticEvidence: () => void;
  readonly sourceLookup: SourceEvidenceLookupResult | null;
  readonly contextMode: 'none' | 'explicit-scoped-note';
  readonly explicitContextNote: string;
  readonly onContextModeChange: (mode: 'none' | 'explicit-scoped-note') => void;
  readonly onExplicitContextNoteChange: (note: string) => void;
  readonly buildPacketDisabled: boolean;
  readonly onBuildPacket: () => void;
  readonly packet: ReviewTaskPacketV1 | null;
  readonly packetByteLength: number;
  readonly packetConsentChecked: boolean;
  readonly packetJsonText: string | null;
  readonly onPacketConsentCheckedChange: (checked: boolean) => void;
  readonly onDownloadPacket: () => void;
}

export function EnrichmentEvidenceExchangeView({
  t,
  sourceRegistry,
  selectedSourceId,
  selectedRegistryEntry,
  onSelectedSourceIdChange,
  sourceLookupDisabled,
  onLookupSyntheticEvidence,
  sourceLookup,
  contextMode,
  explicitContextNote,
  onContextModeChange,
  onExplicitContextNoteChange,
  buildPacketDisabled,
  onBuildPacket,
  packet,
  packetByteLength,
  packetConsentChecked,
  packetJsonText,
  onPacketConsentCheckedChange,
  onDownloadPacket,
}: EnrichmentEvidenceExchangeViewProps) {
  return (
    <div className="workbench-grid-equal">
      {/* Step 2: F3 Typed Source Registry & Offline Synthetic Lookup */}
      <section className="panel stack-md" aria-labelledby="f3-source-heading">
        <div>
          <p className="status-label">{t('review.sourceStep')}</p>
          <h2 id="f3-source-heading">{t('review.b03.exampleEvidenceLookupOffline')}</h2>
        </div>

        <div className="field">
          <label htmlFor="f3-source-select">{t('review.sourceRegistry')}</label>
          <select
            id="f3-source-select"
            className="select"
            data-testid="f3-source-select"
            value={selectedSourceId}
            onChange={(e) => onSelectedSourceIdChange(e.target.value)}
          >
            {sourceRegistry.map((entry) => (
              <option key={entry.sourceId} value={entry.sourceId}>
                {entry.displayName} —{' '}
                {entry.enabled ? t('review.sourceEnabled') : t('review.sourceDisabled')}
              </option>
            ))}
          </select>
        </div>

        <StatusBanner variant="info" live="off" compact data-testid="f3-source-policy-card">
          <div>
            <strong>{t('review.sourceRelease')}</strong> {selectedRegistryEntry.sourceRelease} ·{' '}
            <strong>{t('review.rightsVerified')}</strong>{' '}
            {selectedRegistryEntry.rightsVerified ? t('review.rightsYes') : t('review.rightsNo')}
          </div>
          <div>
            <strong>{t('review.licenseLabel')}</strong> {selectedRegistryEntry.licenseLabel}
          </div>
          {!selectedRegistryEntry.enabled && (
            <div className="tag tag-danger" style={{ marginTop: '0.35rem' }}>
              {selectedRegistryEntry.disabledReason}
            </div>
          )}
        </StatusBanner>

        <button
          type="button"
          className="btn"
          data-testid="lookup-source-btn"
          disabled={sourceLookupDisabled}
          onClick={onLookupSyntheticEvidence}
        >
          {t('review.lookupEvidence')}
        </button>

        {sourceLookup && (
          <div className="stack-sm" data-testid="f3-source-results">
            <p className="small muted">
              Fixture SHA-256: <span className="mono">{sourceLookup.fixtureDigest.slice(0, 16)}…</span>
              {sourceLookup.ambiguousTargetConceptIds.length > 0 && (
                <span className="tag tag-amber" style={{ marginLeft: '0.5rem' }}>
                  {t('review.ambiguousEvidence')}
                </span>
              )}
            </p>
            {sourceLookup.candidates.length === 0 ? (
              <p className="muted small">{t('review.sourceNoMatch')}</p>
            ) : (
              sourceLookup.candidates.map((cand) => (
                <div key={cand.evidenceId} className="concept-card small">
                  <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                    <strong>
                      {cand.targetConceptId} → &quot;{cand.candidateText}&quot; (
                      {formatLanguageUse(cand.candidateLanguage)}, {cand.candidateRole})
                    </strong>
                    <span className="tag tag-amber">{cand.verificationStatus}</span>
                  </div>
                  <div className="muted">{cand.evidenceSnippet}</div>
                  <div className="mono small muted">
                    Ref URI (unfetched): {cand.sourceUri} · {cand.limitations}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* Step 3: F4 External-Review Task Packet Export */}
      <section className="panel stack-md" aria-labelledby="f4-packet-heading">
        <div>
          <p className="status-label">{t('review.packetStep')}</p>
          <h2 id="f4-packet-heading">{t('review.b03.prepareScopedExternalReviewPacket')}</h2>
        </div>

        <div className="field">
          <label htmlFor="f4-context-mode">{t('review.contextMode')}</label>
          <select
            id="f4-context-mode"
            className="select"
            value={contextMode}
            onChange={(e) =>
              onContextModeChange(e.target.value as 'none' | 'explicit-scoped-note')
            }
          >
            <option value="none">{t('review.noContext')}</option>
            <option value="explicit-scoped-note">
              {t('review.contextScoped')}
            </option>
          </select>
        </div>

        {contextMode === 'explicit-scoped-note' && (
          <div className="field">
            <label htmlFor="f4-context-note">{t('review.contextNote')}</label>
            <textarea
              id="f4-context-note"
              className="textarea"
              maxLength={4096}
              value={explicitContextNote}
              onChange={(e) => onExplicitContextNoteChange(e.target.value)}
            />
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary"
          data-testid="build-packet-btn"
          disabled={buildPacketDisabled}
          onClick={onBuildPacket}
        >
          {t('review.buildPacket')}
        </button>

        {packet && (
          <div className="stack-sm" data-testid="f4-packet-preview">
            <StatusBanner variant="info" live="off" compact>
              <div>
                <strong>{t('closure.review.taskId')}</strong>{' '}
                <span className="mono">{packet.taskId}</span> ·{' '}
                <strong>{t('closure.review.digest')}</strong>{' '}
                <span className="mono">{packet.taskDigest.slice(0, 16)}…</span> ·{' '}
                {t('closure.review.size').replace('{count}', () => String(packetByteLength))}
              </div>
              <div style={{ marginTop: '0.25rem' }}>
                {packet.externalUsageInstructions}
              </div>
            </StatusBanner>

            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="packet-consent-checkbox"
                checked={packetConsentChecked}
                onChange={(e) => onPacketConsentCheckedChange(e.target.checked)}
              />
              <span>
                {t('review.packetConsent')}
              </span>
            </label>

            <button
              type="button"
              className="btn"
              data-testid="download-packet-btn"
              disabled={!packetConsentChecked}
              onClick={onDownloadPacket}
            >
              {t('review.downloadPacket')}
            </button>

            <pre className="code-preview" style={{ maxHeight: '12rem' }}>
              {packetJsonText}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
