import type {
  discoverMissingFieldTasks,
  EnrichmentTaskFilterKind,
  EnrichmentTaskKind,
} from '@/application/enrichment-tasks';
import { formatLanguageUse } from '@/domain/schema';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export type EnrichmentDiscoveryPageModel = ReturnType<typeof discoverMissingFieldTasks>;

export interface EnrichmentTargetSelectionViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly taskKindFilter: EnrichmentTaskFilterKind;
  readonly activeTaskKind: EnrichmentTaskKind;
  readonly searchQuery: string;
  readonly selectedTargets: readonly {
    readonly conceptId: string;
    readonly expectedConceptRevision: number;
  }[];
  readonly discoveryPage: EnrichmentDiscoveryPageModel | null;
  readonly storageUnavailable: boolean;
  readonly effectiveRelatedConceptId: string | null;
  readonly onTaskKindFilterChange: (kind: EnrichmentTaskFilterKind) => void;
  readonly onActiveTaskKindChange: (kind: EnrichmentTaskKind) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onToggleTargetSelection: (conceptId: string, expectedConceptRevision: number) => void;
  readonly onSetRelatedFocusConceptId: (conceptId: string) => void;
  readonly onPageChange: (page: number) => void;
}

export function EnrichmentTargetSelectionView({
  t,
  taskKindFilter,
  activeTaskKind,
  searchQuery,
  selectedTargets,
  discoveryPage,
  storageUnavailable,
  effectiveRelatedConceptId,
  onTaskKindFilterChange,
  onActiveTaskKindChange,
  onSearchQueryChange,
  onToggleTargetSelection,
  onSetRelatedFocusConceptId,
  onPageChange,
}: EnrichmentTargetSelectionViewProps) {
  return (
    <>
      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
        <div>
          <p className="status-label">{t('review.b03.step1ChooseAReviewTask')}</p>
          <h2 id="f2-discovery-heading">{t('review.b03.selectIncompleteConceptsMax50Targets')}</h2>
        </div>
        <div className="row-inline">
          <span className="tag" data-testid="selected-targets-count">
            {selectedTargets.length} {t('discover.b03.selected')}
          </span>
        </div>
      </div>

      <div className="task-filter-strip" role="group" aria-label={t('review.b03.findMissingInformation')}>
        {([
          ['all', t('review.b03.allEligibleTasks')],
          ['missing-tr', t('review.b03.missingTurkish')],
          ['missing-en', t('review.b03.missingEnglish')],
          ['unspecified-role', t('review.b03.unspecifiedRole')],
          ['undetermined-language', t('review.b03.undeterminedLanguage')],
          ['candidate-review', t('review.b03.candidateReviewUnasserted')],
        ] as const).map(([kind, label]) => (
          <button
            type="button"
            key={kind}
            className="btn btn-sm"
            aria-pressed={taskKindFilter === kind}
            onClick={() => onTaskKindFilterChange(kind)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="small muted">{t('review.b03.noRecordsAreSelectedAutomaticallyChoosing')}</p>
      <p className="small" data-testid="review-current-objective">
        {t('review.b03.reviewObjective')}{' '}
        {({
          'missing-tr': t('review.b03.missingTurkish'),
          'missing-en': t('review.b03.missingEnglish'),
          'unspecified-role': t('review.b03.unspecifiedRole'),
          'undetermined-language': t('review.b03.undeterminedLanguage'),
          'candidate-review': t('review.b03.candidateReviewUnasserted'),
        } as const)[activeTaskKind]}
      </p>
      <details data-testid="review-advanced-selection">
        <summary>{t('review.b03.advancedReviewSelection')}</summary>
        <div className="form-grid" style={{ marginTop: '0.75rem' }}>
          <div className="field">
            <label htmlFor="f2-task-filter">{t('review.b03.discoveryFilter')}</label>
            <select
              id="f2-task-filter"
              className="select"
              data-testid="f2-task-filter-select"
              value={taskKindFilter}
              onChange={(e) =>
                onTaskKindFilterChange(e.target.value as EnrichmentTaskFilterKind)
              }
            >
              <option value="all">{t('review.b03.allEligibleTasks')}</option>
              <option value="missing-tr">{t('review.b03.missingTurkish')}</option>
              <option value="missing-en">{t('review.b03.missingEnglish')}</option>
              <option value="unspecified-role">{t('review.b03.unspecifiedRole')}</option>
              <option value="undetermined-language">{t('review.b03.undeterminedLanguage')}</option>
              <option value="candidate-review">{t('review.b03.candidateReviewUnasserted')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="f2-active-task-kind">{t('review.b03.reviewObjective2')}</label>
            <select
              id="f2-active-task-kind"
              className="select"
              data-testid="f2-active-kind-select"
              value={activeTaskKind}
              onChange={(e) =>
                onActiveTaskKindChange(e.target.value as EnrichmentTaskKind)
              }
            >
              <option value="missing-tr">{t('review.b03.missingTurkish')}</option>
              <option value="missing-en">{t('review.b03.missingEnglish')}</option>
              <option value="unspecified-role">{t('review.b03.unspecifiedRole')}</option>
              <option value="undetermined-language">{t('review.b03.undeterminedLanguage')}</option>
              <option value="candidate-review">{t('review.b03.candidateReviewUnasserted')}</option>
            </select>
          </div>
        </div>
      </details>
      <p className="small muted">{t('review.b03.inspectDefinitionsAndPossibleDuplicatesIn')}</p>
      <div className="field">
        <label htmlFor="f2-search-query">{t('review.b03.searchConceptIdOrForm')}</label>
        <input
          id="f2-search-query"
          className="input"
          type="search"
          value={searchQuery}
          placeholder={t('review.caseFilter')}
          onChange={(e) => onSearchQueryChange(e.target.value)}
        />
      </div>

      {!discoveryPage || discoveryPage.items.length === 0 ? (
        <div className="empty-state" data-testid="f2-empty-state">
          <h3>{t('review.b03.noEligibleMissingFieldConceptsFound')}</h3>
          <p>{t('review.b03.addTestConceptsInLexiconOr')}</p>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('review.select')}</th>
                  <th>{t('review.recordDetails')}</th>
                  <th>{t('review.currentExpressions')}</th>
                  <th>{t('review.eligibleNeeds')}</th>
                  <th>{t('review.status')}</th>
                </tr>
              </thead>
              <tbody>
                {discoveryPage.items.map((item) => {
                  const isSelected = selectedTargets.some(
                    (target) => target.conceptId === item.conceptId,
                  );
                  return (
                    <tr
                      key={item.conceptId}
                      className={isSelected ? 'row-selected' : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`${t('review.selectConcept')} ${item.conceptId}`}
                          data-testid={`select-target-${item.conceptId}`}
                          checked={isSelected}
                          disabled={storageUnavailable}
                          onChange={() =>
                            onToggleTargetSelection(
                              item.conceptId,
                              item.conceptRevision,
                            )
                          }
                        />
                      </td>
                      <td>
                        <details>
                          <summary className="small">Rev {item.conceptRevision}</summary>
                          <span className="mono small">{item.conceptId}</span>
                        </details>
                      </td>
                      <td>
                        <div className="stack-sm">
                          {item.expressions.map((expr) => (
                            <div key={expr.id}>
                              <strong>{expr.text}</strong>{' '}
                              <span className="tag">{formatLanguageUse(expr.language)}</span>{' '}
                              <span className="tag">{t(`termRole.${expr.role}`)}</span>
                              {expr.protected && (
                                <span className="tag tag-amber">{t('review.protected')}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div className="row-inline">
                          {item.eligibleKinds.map((kind) => (
                            <span key={kind} className="tag tag-indigo">
                              {({
                                'missing-tr': t('review.b03.missingTurkish'),
                                'missing-en': t('review.b03.missingEnglish'),
                                'unspecified-role': t('review.b03.unspecifiedRole'),
                                'undetermined-language': t('review.b03.undeterminedLanguage'),
                                'candidate-review': t('review.b03.candidateReviewUnasserted'),
                              } as const)[kind]}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="small muted">
                        {item.homonymSiblingCount > 0 && (
                          <span className="tag tag-amber">
                            {item.homonymSiblingCount} {t('review.homonymCount')}
                          </span>
                        )}
                        {item.regionalEnglishWarning && item.regionalEnglishTags.length > 0 && (
                          <div
                            className="tag tag-amber"
                            data-testid={`enrichment-regional-en-warning-${item.conceptId}`}
                            style={{ marginTop: '0.25rem', whiteSpace: 'normal' }}
                          >
                            {t('review.regionalEnglishWarning').replace(
                              '{tags}',
                              item.regionalEnglishTags.join(', '),
                            )}
                          </div>
                        )}
                        <div>{t('review.missingNotError')}</div>
                        <div style={{ marginTop: '0.25rem' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-subtle"
                            data-testid={`enrichment-inspect-related-${item.conceptId}`}
                            onClick={() => onSetRelatedFocusConceptId(item.conceptId)}
                          >
                            {effectiveRelatedConceptId === item.conceptId
                              ? t('review.inspectingRelated')
                              : t('review.inspectRelated')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <span className="muted small">
              {t('lexicon.b03.page')} {discoveryPage.page} {t('lexicon.b03.of')}{' '}
              {discoveryPage.totalPages} ({discoveryPage.totalItems}{' '}
              {t('lexicon.b03.concepts')})
            </span>
            <div className="row-inline">
              <button
                type="button"
                className="btn btn-sm"
                disabled={discoveryPage.page <= 1}
                onClick={() => onPageChange(discoveryPage.page - 1)}
              >
                {t('review.previousPage')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={discoveryPage.page >= discoveryPage.totalPages}
                onClick={() => onPageChange(discoveryPage.page + 1)}
              >
                {t('review.nextPage')}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
