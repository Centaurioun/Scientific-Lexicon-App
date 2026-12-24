'use client';

import type { StagingRecordedPromotionStatusVerification } from '@/application/staging-promotion';
import type { StagingCollectionRecord } from '@/domain/staging-collections';
import { getPromotionStatusLabel } from '../staging-collections-i18n';

export interface StagingPromotionReceiptListViewProps {
  readonly locale: 'en' | 'tr';
  readonly receipts: NonNullable<StagingCollectionRecord['promotionReceipts']>;
  readonly verification: StagingRecordedPromotionStatusVerification;
}

export function StagingPromotionReceiptListView({
  locale,
  receipts,
  verification,
}: StagingPromotionReceiptListViewProps) {
  if (receipts.length === 0) return null;
  const tr = locale === 'tr';

  return (
    <div className="stack-xs" data-testid="staging-promotion-receipts-list">
      <strong className="small">
        {tr
          ? `Kayıtlı Kanonik Aktarım Makbuzları (${receipts.length})`
          : `Recorded Canonical Promotion Receipts (${receipts.length})`}
      </strong>
      {verification.unverifiedBatchIds.size > 0 && (
        <div
          className="notice-banner"
          data-testid="staging-promotion-unverified-receipts-banner"
          style={{
            borderColor: 'var(--amber)',
            background: 'color-mix(in srgb, var(--amber) 12%, transparent)',
          }}
        >
          {tr
            ? `${verification.unverifiedBatchIds.size} aktarım makbuzu etkin kanonik Sözlük geçmişiyle veya oturum dışı RAM seçimleriyle bağımsız olarak doğrulanamadı (tarihsel iddia olarak tutuluyor; kanonik Sözlüğe dokunulmadı).`
            : `${verification.unverifiedBatchIds.size} recorded promotion receipt(s) could not be independently verified against active canonical Lexicon history or persisted row inputs (shown as unverified historical claims; canonical Lexicon unchanged).`}
        </div>
      )}
      <div className="stack-xs">
        {receipts.map((r) => {
          const isVerified = verification.verifiedBatchIds.has(r.batchId);
          const statusLabel = isVerified
            ? r.createdConceptIds.length > 0 && r.updatedConceptIds.length === 0
              ? getPromotionStatusLabel('promoted-new', locale)
              : r.createdConceptIds.length === 0 && r.updatedConceptIds.length > 0
                ? getPromotionStatusLabel('promoted-enriched', locale)
                : tr
                  ? 'Aktarıldı (Karma Grup)'
                  : 'Promoted (Mixed)'
            : verification.unverifiedReasonByBatchId[r.batchId] === 'no-canonical-batch'
              ? tr
                ? 'Doğrulanmamış İddia (Kanonik Kanıt Yok)'
                : 'Unverified Receipt Claim (No Canonical Backing)'
              : tr
                ? 'Doğrulanmamış / RAM Dışı Aktarım Makbuzu'
                : 'Unverified Attribution Receipt';
          const attributions = r.fieldAttributions ?? [];
          const aiAcceptedCount = attributions.filter(
            (a) => a.fieldOrigin === 'staging-ai-accepted',
          ).length;
          const humanEditedCount = attributions.filter(
            (a) => a.fieldOrigin === 'human-edited',
          ).length;
          const rawImportCount = attributions.filter(
            (a) => a.fieldOrigin === 'raw-import',
          ).length;
          const aiModels = Array.from(
            new Set(
              attributions
                .filter((a) => a.providerId && a.modelId)
                .map((a) => `${a.providerId}/${a.modelId}`),
            ),
          );
          const attributionUnavailableAfterRecovery =
            r.fieldAttributionStatus === 'unavailable-after-recovery' ||
            (Boolean(r.recoveredFromCanonicalAudit) && attributions.length === 0);
          return (
            <div
              key={r.batchId}
              className="concept-card stack-xs"
              style={{
                padding: '0.5rem 0.7rem',
              }}
            >
              <div
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.35rem',
                }}
              >
                <span className="small">
                  <strong>Batch #{r.batchIndex}</strong> · Rev{' '}
                  <code>{r.committedLibraryRevision}</code> · {r.promotedRowIds.length}{' '}
                  {tr ? 'satır' : 'rows'} · {r.createdConceptIds.length}{' '}
                  {tr ? 'yeni' : 'new'} · {r.updatedConceptIds.length}{' '}
                  {tr ? 'güncellenen' : 'updated'}
                </span>
                <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                  <span
                    className="tag"
                    data-testid={`staging-promotion-receipt-noncanonical-${r.batchIndex}`}
                  >
                    {tr
                      ? 'Kanonik Dışı Kalıcı Hazırlık Makbuzu'
                      : 'Non-canonical persisted staging receipt'}
                  </span>
                  {r.recoveredFromCanonicalAudit && (
                    <span className="tag tag-amber">
                      {tr ? 'Denetimden Kurtarıldı' : 'Recovered'}
                    </span>
                  )}
                  <span
                    className={isVerified ? 'tag tag-accent' : 'tag tag-amber'}
                    data-testid={`staging-promotion-receipt-status-${r.batchIndex}`}
                  >
                    {statusLabel.replace(/\(.*\)/, '').trim()} ({r.opIds.length} ops)
                  </span>
                </div>
              </div>
              {attributions.length > 0 && (
                <div
                  className="muted small"
                  data-testid={`staging-promotion-receipt-attributions-${r.batchIndex}`}
                >
                  {tr ? 'Alan kökeni:' : 'Field attribution:'}{' '}
                  {aiAcceptedCount > 0
                    ? `${aiAcceptedCount} ${tr ? 'YZ kabul' : 'AI-accepted'}`
                    : null}
                  {aiAcceptedCount > 0 && (humanEditedCount > 0 || rawImportCount > 0) ? ' · ' : null}
                  {humanEditedCount > 0
                    ? `${humanEditedCount} ${tr ? 'insan düzenlemesi' : 'human-edited'}`
                    : null}
                  {humanEditedCount > 0 && rawImportCount > 0 ? ' · ' : null}
                  {rawImportCount > 0
                    ? `${rawImportCount} ${tr ? 'ham içe aktarım' : 'raw-import'}`
                    : null}
                  {aiModels.length > 0 ? ` · ${aiModels.join(', ')}` : ''}
                </div>
              )}
              {attributionUnavailableAfterRecovery && (
                <div
                  className="muted small"
                  data-testid={`staging-promotion-receipt-missing-attribution-${r.batchIndex}`}
                >
                  {tr
                    ? 'Alan düzeyinde YZ/insan kökeni çökme kurtarma sırasında korunamadı ve kanonik denetim günlüğünden çıkarsanmadı.'
                    : 'Per-field AI/human attribution was not retained across crash recovery and is not inferred from canonical audit logs.'}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
