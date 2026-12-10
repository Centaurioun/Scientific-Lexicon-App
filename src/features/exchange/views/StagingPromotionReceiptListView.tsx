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
          return (
            <div
              key={r.batchId}
              className="concept-card row-inline"
              style={{
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                padding: '0.5rem 0.7rem',
              }}
            >
              <span className="small">
                <strong>Batch #{r.batchIndex}</strong> · Rev{' '}
                <code>{r.committedLibraryRevision}</code> · {r.promotedRowIds.length}{' '}
                {tr ? 'satır' : 'rows'} · {r.createdConceptIds.length}{' '}
                {tr ? 'yeni' : 'new'} · {r.updatedConceptIds.length}{' '}
                {tr ? 'güncellenen' : 'updated'}
              </span>
              <div className="row-inline" style={{ gap: '0.35rem' }}>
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
          );
        })}
      </div>
    </div>
  );
}
