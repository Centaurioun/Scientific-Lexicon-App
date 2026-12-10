import type { retrievePhrasebankContextualMatches } from '@/application/phrasebank-discovery';
import { formatLanguageUse } from '@/domain/schema';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { presentRetrievalAdvisoryLabel } from '@/features/ui-locale/retrieval-copy';

type PhrasebankContextualReport = ReturnType<typeof retrievePhrasebankContextualMatches>;

export interface PhrasebankContextResultsViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly locale: UiLocale;
  readonly phraseMatches: PhrasebankContextualReport['phraseMatches'];
  readonly ruleMatches: PhrasebankContextualReport['ruleMatches'];
  readonly onFocusPhrase: (
    item: PhrasebankContextualReport['phraseMatches'][number],
  ) => void;
  readonly onInspectRule: (
    item: PhrasebankContextualReport['ruleMatches'][number],
  ) => void;
}

export function PhrasebankContextResultsView({
  t,
  locale,
  phraseMatches,
  ruleMatches,
  onFocusPhrase,
  onInspectRule,
}: PhrasebankContextResultsViewProps) {
  return (
    <>
      {phraseMatches.length > 0 && (
        <div className="stack-xs" data-testid="phrasebank-contextual-phrases-list">
          <strong className="small">
            {t('closure26.context.matches').replace('{count}', String(phraseMatches.length))}
          </strong>
          {phraseMatches.slice(0, 8).map((item) => (
            <div
              key={item.phrase.id}
              className="concept-card stack-xs"
              data-testid={`phrasebank-contextual-phrase-${item.phrase.id}`}
            >
              <div
                className="row-inline"
                style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
              >
                <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                  <span className="tag tag-mono">#{item.hit.fusedRank}</span>
                  <strong>{item.hit.primarySurface}</strong>
                  <span className="tag tag-indigo">
                    {t(`pb.section.${item.phrase.section}`)}
                  </span>
                  <span className="tag">
                    {t(`studio.rhetorical.${item.phrase.rhetoricalFunction}`)}
                  </span>
                  <span className="tag">{presentRetrievalAdvisoryLabel(locale, item.hit.advisoryStatusLabel)}</span>
                  {item.hit.matchedField && item.hit.matchedField !== 'surface' && (
                    <span className="tag tag-amber">
                      {t('closure26.context.via').replace(/\{(field|surface)\}/g, (_, name) => name === 'field' ? item.hit.matchedField ?? '' : item.hit.matchedSurface ?? '')}
                    </span>
                  )}
                  {item.denseOmittedByFacetProjection && (
                    <span className="tag">
                      {t('closure26.context.lexicalOnly')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onFocusPhrase(item)}
                >
                  {t('closure26.context.focus')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {ruleMatches.length > 0 && (
        <div className="stack-xs" data-testid="phrasebank-contextual-rules-list">
          <strong className="small">
            {t('closure26.context.rules').replace('{count}', String(ruleMatches.length))}
          </strong>
          {ruleMatches.slice(0, 6).map((item) => (
            <div
              key={item.rule.id}
              className="concept-card stack-xs"
              data-testid={`phrasebank-contextual-rule-${item.rule.id}`}
            >
              <div
                className="row-inline"
                style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
              >
                <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                  <span className="tag tag-amber">{t('studio.declarative')}</span>
                  <strong className="mono">{item.rule.literalTarget}</strong>
                  {item.rule.preferredReplacement && (
                    <span className="tag tag-accent">
                      &rarr; {item.rule.preferredReplacement}
                    </span>
                  )}
                  <span className="tag">{t('closure26.context.ruleScope').replace('{scope}', () => item.rule.scopeSection)}</span>
                  <span className="tag tag-mono">
                    {formatLanguageUse(item.rule.language)}
                  </span>
                  {item.attachedToActiveProfile && (
                    <span className="tag tag-indigo">{t('pb.audit.activeProfile')}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onInspectRule(item)}
                >
                  {t('pb.audit.inspectRule')}
                </button>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                {item.rule.rationale}
              </p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
