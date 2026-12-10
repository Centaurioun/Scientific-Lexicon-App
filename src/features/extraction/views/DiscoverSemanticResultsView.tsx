'use client';

import type {
  SemanticConceptSuggestion,
  TerminologyRetrievalReport,
} from '@/application/semantic-similarity';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';
import {
  presentRetrievalExplanation,
  presentRetrievalRejection,
} from '@/features/ui-locale/retrieval-copy';

export interface DiscoverHybridCoverageSummary {
  readonly mode: TerminologyRetrievalReport['mode'];
  readonly denseIndexedCount: number;
  readonly totalEligibleCount: number;
  readonly denseMissingCount: number;
  readonly denseStaleCount: number;
  readonly denseIncompatibleCount: number;
  readonly denseRejectionReason: TerminologyRetrievalReport['denseRejectionReason'];
}

export interface DiscoverSemanticResultsViewProps {
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
  readonly hybridCoverage: DiscoverHybridCoverageSummary | null;
  readonly hasEphemeralQueryRecord: boolean;
  readonly queryError: string | null;
  readonly semanticSuggestions: readonly SemanticConceptSuggestion[];
  readonly onLinkConcept?: (conceptId: string) => void;
}

export function DiscoverSemanticResultsView({
  locale,
  t,
  hybridCoverage,
  hasEphemeralQueryRecord,
  queryError,
  semanticSuggestions,
  onLinkConcept,
}: DiscoverSemanticResultsViewProps) {
  return (
    <>
      {hybridCoverage && (
        <div
          className="muted small"
          data-testid="inspector-semantic-coverage"
          style={{ marginTop: '0.25rem', fontSize: '0.74rem' }}
        >
          {hybridCoverage.mode === 'hybrid-rrf'
            ? t('retrieval.hybridCoverage')
                .replace('{indexed}', String(hybridCoverage.denseIndexedCount))
                .replace('{total}', String(hybridCoverage.totalEligibleCount))
                .replace('{missing}', String(hybridCoverage.denseMissingCount))
                .replace(
                  '{stale}',
                  String(
                    hybridCoverage.denseStaleCount > 0
                      ? ', ' + hybridCoverage.denseStaleCount + ' ' + t('retrieval.stale')
                      : '',
                  ),
                )
                .replace(
                  '{incompatible}',
                  String(
                    hybridCoverage.denseIncompatibleCount > 0
                      ? ', ' +
                          hybridCoverage.denseIncompatibleCount +
                          ' ' +
                          t('retrieval.incompatible')
                      : '',
                  ),
                )
            : t('retrieval.lexicalCoverage')
                .replace('{total}', String(hybridCoverage.totalEligibleCount))
                .replace(
                  '{query}',
                  String(hasEphemeralQueryRecord ? t('retrieval.ready') : t('retrieval.notRun')),
                )}
          {hybridCoverage.denseRejectionReason && (
            <div style={{ color: 'var(--d-warning)', marginTop: '0.15rem' }}>
              {t('retrieval.fallback')}{' '}
              {presentRetrievalRejection(locale, hybridCoverage.denseRejectionReason)}
            </div>
          )}
        </div>
      )}
      {queryError && (
        <p className="small" style={{ color: 'var(--danger)', margin: '0.25rem 0 0 0' }}>
          {t('retrieval.queryFailed')}
        </p>
      )}
      {semanticSuggestions.length === 0 ? (
        <p className="muted small" style={{ margin: '0.3rem 0 0 0' }}>
          {t('inspector.noSimilar')}
        </p>
      ) : (
        <div className="stack-sm" style={{ marginTop: '0.4rem' }}>
          {semanticSuggestions.map((sug) => {
            const isExactOrPrefix = sug.exactMatchTier !== 'none';
            return (
              <div
                key={sug.conceptId}
                data-testid={`inspector-lexicon-suggestion-${sug.conceptId}`}
                style={{
                  padding: '0.45rem 0.55rem',
                  borderRadius: '4px',
                  backgroundColor: 'var(--d-surface)',
                  border: '1px solid var(--d-border)',
                  fontSize: '0.78rem',
                }}
              >
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
                >
                  <strong>
                    {sug.preferredLabel}{' '}
                    <span className="muted" style={{ fontWeight: 400 }}>
                      ({sug.domain})
                    </span>
                  </strong>
                  <div className="row-inline" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
                    <span
                      className="tag"
                      style={
                        sug.exactCaseMatched
                          ? { backgroundColor: '#dcfce7', color: '#166534', fontWeight: 600 }
                          : isExactOrPrefix
                            ? { backgroundColor: '#eff6ff', color: '#1e40af' }
                            : undefined
                      }
                    >
                      {sug.exactCaseMatched
                        ? t('retrieval.exact')
                        : isExactOrPrefix
                          ? t('retrieval.surfaceTier') + ' ' + t(`retrieval.tier.${sug.exactMatchTier}`)
                          : t('retrieval.advisoryNeighbor')}
                    </span>
                    <span className="tag">
                      {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                        ? `RRF ${sug.rrfScore.toFixed(4)} · ${t('retrieval.localModelLabel')}`
                        : sug.sourceKind === 'local-embeddinggemma2-sts'
                          ? `${t('retrieval.cosineLabel')} ${sug.similarity.toFixed(3)} · ${t('retrieval.localModelLabel')} (STS)`
                          : `${sug.exactCaseMatched ? t('retrieval.exactShort') : `${t('retrieval.lexical')} ${sug.similarity.toFixed(3)}`} · ${t('retrieval.lexicalAdvisory')}`}
                    </span>
                  </div>
                </div>
                {sug.definitionText && (
                  <div className="small" style={{ marginTop: '0.2rem' }}>
                    <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                    {sug.definitionText.length > 160
                      ? `${sug.definitionText.slice(0, 160)}…`
                      : sug.definitionText}
                  </div>
                )}
                {sug.aliases && sug.aliases.length > 0 && (
                  <div className="muted small" style={{ marginTop: '0.15rem' }}>
                    <strong>{t('lexicon.b03.expressions')}:</strong>{' '}
                    {sug.aliases.slice(0, 5).join(', ')}
                  </div>
                )}
                <div className="muted small" style={{ marginTop: '0.15rem' }}>
                  {presentRetrievalExplanation(locale, sug)} &middot;{' '}
                  <em>{t('inspector.unverified')}</em>
                </div>
                {onLinkConcept && (
                  <div className="row-inline" style={{ gap: '0.35rem', marginTop: '0.3rem' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onLinkConcept(sug.conceptId)}
                    >
                      {t('inspector.linkSynonymTarget')} {sug.preferredLabel}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
