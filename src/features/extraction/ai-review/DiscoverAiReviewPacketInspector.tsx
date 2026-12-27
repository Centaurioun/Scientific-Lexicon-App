'use client';

import { FormField } from '@/components/FormField';
import type { DiscoverAiMultiPacketPlan } from '@/application/discover-ai-review';
import type { DiscoverAiReviewPacketV1 } from '@/domain/discover-ai-review';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface DiscoverAiReviewPacketInspectorProps {
  readonly activePacket: DiscoverAiReviewPacketV1 | null;
  readonly packetPlan: DiscoverAiMultiPacketPlan | null;
  readonly safeInspectedIdx: number;
  readonly importJsonText: string;
  readonly t: (key: UiMessageKey) => string;
  readonly onSelectPacket: (index: number) => void;
  readonly onImportTextChange: (text: string) => void;
  readonly onImportResponse: () => void;
}

export function DiscoverAiReviewPacketInspector({
  activePacket,
  packetPlan,
  safeInspectedIdx,
  importJsonText,
  t,
  onSelectPacket,
  onImportTextChange,
  onImportResponse,
}: DiscoverAiReviewPacketInspectorProps) {
  return (
    <div
      data-testid="ai-review-packet-inspector"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
        gap: '0.85rem',
        padding: '0.85rem',
        backgroundColor: '#f1f5f9',
        borderRadius: '6px',
        border: '1px solid #cbd5e1',
      }}
    >
      <div>
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}
        >
          <strong className="small">{t('aiReview.preview')}</strong>
          {packetPlan && packetPlan.packets.length > 1 && (
            <label className="small">
              Packet:{' '}
              <select
                className="select"
                data-testid="ai-review-packet-inspector-select"
                value={safeInspectedIdx}
                onChange={(e) => onSelectPacket(Number(e.target.value))}
              >
                {packetPlan.packets.map((pkt, idx) => (
                  <option key={pkt.packet.packetDigest} value={idx}>
                    Packet {pkt.packetIndex} of {packetPlan.packets.length} ({pkt.groupCount} groups)
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <FormField label={t('aiReview.preview')} hideLabel>
          {(controlProps) => (
            <textarea
              {...controlProps}
              readOnly
              className="input mono"
              value={activePacket ? JSON.stringify(activePacket, null, 2) : ''}
              rows={7}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
          )}
        </FormField>
      </div>
      <div>
        <FormField label={t('aiReview.importResponse')}>
          {(controlProps) => (
            <textarea
              {...controlProps}
              className="input mono"
              data-testid="ai-review-import-textarea"
              placeholder={t('aiReview.jsonPlaceholder')}
              value={importJsonText}
              onChange={(e) => onImportTextChange(e.target.value)}
              rows={5}
              style={{ width: '100%', marginTop: '0.35rem', fontSize: '0.75rem' }}
            />
          )}
        </FormField>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-testid="import-ai-review-response-btn"
          onClick={onImportResponse}
          style={{ marginTop: '0.4rem' }}
        >
          {t('aiReview.validateJson')}
        </button>
      </div>
    </div>
  );
}
