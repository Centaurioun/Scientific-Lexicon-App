'use client';

import type { StudioFocusedLocalContextReport } from '@/application/writing-qa-context-retrieval';
import {
  IMRAD_SECTION_LABELS,
  RHETORICAL_FUNCTION_LABELS,
} from '@/domain/phrasebank';
import { formatLanguageUse } from '@/domain/schema';
import { MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT } from '@/domain/writing-qa-advisory';
import { presentStudioLocalMatch } from '@/features/ui-locale/ai-connection-copy';
import type { UiLocale, UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { presentRetrievalAdvisoryLabel } from '@/features/ui-locale/retrieval-copy';

export interface StudioLocalContextResultsViewProps {
  readonly locale: UiLocale;
  readonly t: (key: UiMessageKey) => string;
  readonly localContextReport: StudioFocusedLocalContextReport;
  readonly hasPolicyWorkspace: boolean;
  readonly rawFocusSurface: string;
  readonly selectedAdditionalConceptIds: readonly string[];
  readonly outboundConceptIds: ReadonlySet<string>;
  readonly onToggleAdditionalConcept: (conceptId: string, checked: boolean) => void;
}

export function StudioLocalContextResultsView({
  locale,
  t,
  localContextReport,
  hasPolicyWorkspace,
  rawFocusSurface,
  selectedAdditionalConceptIds,
  outboundConceptIds,
  onToggleAdditionalConcept,
}: StudioLocalContextResultsViewProps) {
  return (
    <>
      <div className="stack-xs" data-testid="studio-local-terminology-list">
        <strong className="small">
          {t('studio.localTerms')} ({localContextReport.terminologyMatches.length}) —{' '}
          {t('studio.priority')}
        </strong>
        {localContextReport.terminologyMatches.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            {t('studio.noTerminology')}
          </p>
        ) : (
          localContextReport.terminologyMatches.map((item) => {
            const isSelectedExtra = selectedAdditionalConceptIds.includes(
              item.conceptId,
            );
            const includedInOutbound = outboundConceptIds.has(item.conceptId);
            return (
              <div
                key={item.conceptId}
                className="panel panel-subtle stack-xs"
                data-testid={`studio-local-term-${item.conceptId}`}
                style={{ padding: '0.55rem 0.75rem' }}
              >
                <div
                  className="row-inline"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}
                >
                  <div
                    className="row-inline"
                    style={{ flexWrap: 'wrap', gap: '0.35rem' }}
                  >
                    <strong>{item.preferredLabel}</strong>
                    <span className="mono small muted">
                      [{item.expressions.join(', ')}]
                    </span>
                    <span className="tag tag-indigo">
                      {presentStudioLocalMatch(locale, item.advisoryStatusLabel)}
                    </span>
                    {item.protectedByAssertion && (
                      <span className="tag tag-amber">{t('qa.findings.protected')}</span>
                    )}
                    {includedInOutbound && (
                      <span
                        className="tag tag-green"
                        data-testid={`studio-term-outbound-badge-${item.conceptId}`}
                      >
                        {t('studio.outbound')}
                      </span>
                    )}
                  </div>
                  {item.eligibleForOutboundSelection && (
                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        data-testid={`studio-select-extra-concept-${item.conceptId}`}
                        checked={isSelectedExtra}
                        onChange={(e) =>
                          onToggleAdditionalConcept(
                            item.conceptId,
                            e.target.checked,
                          )
                        }
                      />
                      <span>
                        {t('studio.includeOutbound')}{' '}
                        {MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT})
                      </span>
                    </label>
                  )}
                </div>
                {item.definitionText && (
                  <p className="small muted" style={{ margin: 0 }}>
                    {item.domain}: {item.definitionText}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      {hasPolicyWorkspace && (
        <div className="stack-xs" data-testid="studio-local-phrasebank-list">
          <strong className="small">
            {t('studio.localPolicy')} ({localContextReport.phrasebankMatches.length}{' '}
            {t('pb.secondary.phrasesCount')},{' '}
            {localContextReport.editorialRuleMatches.length} {t('pb.secondary.rules')} ·{' '}
            {t('studio.localOnly')})
          </strong>
          {localContextReport.phrasebankMatches.length === 0 &&
          localContextReport.editorialRuleMatches.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              {t('studio.noPolicy')}{' '}
              <code className="mono">{rawFocusSurface || '—'}</code>.
            </p>
          ) : (
            <>
              {localContextReport.phrasebankMatches.map((pm) => (
                <div
                  key={pm.phrase.id}
                  className="panel panel-subtle stack-xs"
                  data-testid={`studio-local-phrase-${pm.phrase.id}`}
                  style={{ padding: '0.5rem 0.7rem' }}
                >
                  <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                    <span className="tag tag-indigo">
                      {locale === 'en'
                        ? IMRAD_SECTION_LABELS[pm.phrase.section]
                        : t(`pb.section.${pm.phrase.section}`)}
                    </span>
                    <span className="tag">
                      {locale === 'en'
                        ? RHETORICAL_FUNCTION_LABELS[pm.phrase.rhetoricalFunction]
                        : t(`studio.rhetorical.${pm.phrase.rhetoricalFunction}`)}
                    </span>
                    <strong>{pm.hit.primarySurface}</strong>
                    <span className="tag">
                      {presentRetrievalAdvisoryLabel(locale, pm.hit.advisoryStatusLabel)}
                    </span>
                  </div>
                </div>
              ))}
              {localContextReport.editorialRuleMatches.map((rm) => (
                <div
                  key={rm.rule.id}
                  className="panel panel-subtle stack-xs"
                  data-testid={`studio-local-rule-${rm.rule.id}`}
                  style={{ padding: '0.5rem 0.7rem' }}
                >
                  <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                    <span className="tag tag-amber">{t('studio.declarative')}</span>
                    <strong className="mono">{rm.rule.literalTarget}</strong>
                    {rm.rule.preferredReplacement && (
                      <span className="tag tag-accent">
                        &rarr; {rm.rule.preferredReplacement}
                      </span>
                    )}
                    <span className="tag">
                      {t('studio.ruleScope')} {t(`pb.section.${rm.rule.scopeSection}`)}
                    </span>
                    <span className="tag tag-mono">
                      {formatLanguageUse(rm.rule.language)}
                    </span>
                  </div>
                  <p className="small muted" style={{ margin: 0 }}>
                    {rm.rule.rationale}
                  </p>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}
