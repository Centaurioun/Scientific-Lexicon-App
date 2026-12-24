import type {
  PhraseSearchLanguageFilter,
  PhraseSearchSortMode,
} from '@/application/phrasebank-discovery';
import {
  ACADEMIC_REGISTER_LABELS,
  IMRAD_SECTION_LABELS,
  RHETORICAL_FUNCTION_LABELS,
  type AcademicRegister,
  type ImradSection,
  type PhraseKind,
  type RhetoricalFunction,
  type VariantRole,
} from '@/domain/phrasebank';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface PhrasebankFilterViewProps {
  readonly t: (key: UiMessageKey) => string;
  readonly totalMatches: number;
  readonly isExactMatchMode: boolean;
  readonly searchQuery: string;
  readonly languageFilter: PhraseSearchLanguageFilter;
  readonly sectionFilter: 'all' | ImradSection;
  readonly functionFilter: 'all' | RhetoricalFunction;
  readonly registerFilter: 'all' | AcademicRegister;
  readonly kindFilter: 'all' | PhraseKind;
  readonly roleFilter: 'all' | VariantRole;
  readonly sortMode: PhraseSearchSortMode;
  readonly advisoryFoldedSearch: boolean;
  readonly includeArchived: boolean;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onLanguageFilterChange: (filter: PhraseSearchLanguageFilter) => void;
  readonly onSectionFilterChange: (filter: 'all' | ImradSection) => void;
  readonly onFunctionFilterChange: (filter: 'all' | RhetoricalFunction) => void;
  readonly onRegisterFilterChange: (filter: 'all' | AcademicRegister) => void;
  readonly onKindFilterChange: (filter: 'all' | PhraseKind) => void;
  readonly onRoleFilterChange: (filter: 'all' | VariantRole) => void;
  readonly onSortModeChange: (mode: PhraseSearchSortMode) => void;
  readonly onAdvisoryFoldedSearchChange: (folded: boolean) => void;
  readonly onIncludeArchivedChange: (include: boolean) => void;
}

export function PhrasebankFilterView({
  t,
  totalMatches,
  isExactMatchMode,
  searchQuery,
  languageFilter,
  sectionFilter,
  functionFilter,
  registerFilter,
  kindFilter,
  roleFilter,
  sortMode,
  advisoryFoldedSearch,
  includeArchived,
  onSearchQueryChange,
  onLanguageFilterChange,
  onSectionFilterChange,
  onFunctionFilterChange,
  onRegisterFilterChange,
  onKindFilterChange,
  onRoleFilterChange,
  onSortModeChange,
  onAdvisoryFoldedSearchChange,
  onIncludeArchivedChange,
}: PhrasebankFilterViewProps) {
  return (
    <>
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">{t('pb.audit.discovery')}</p>
          <h2 id="phrase-list-heading">
            {t('pb.audit.entries')} ({totalMatches})
          </h2>
          <p className="small muted">{t('pb.audit.inspectBody')}</p>
        </div>
        <span className="tag">
          {t('pb.audit.mode')} {isExactMatchMode ? t('pb.audit.exactMode') : t('pb.audit.foldedMode')}
        </span>
      </div>

      {/* Unified Design D Frame 13: Quick manuscript section filter buttons */}
      <div
        className="row-inline"
        role="group"
        aria-label={t('pb.audit.sectionFilter')}
        data-testid="phrasebank-section-quick-filters"
        style={{ flexWrap: 'wrap', gap: '0.4rem' }}
      >
        <button
          type="button"
          className={sectionFilter === 'all' ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
          aria-pressed={sectionFilter === 'all'}
          onClick={() => onSectionFilterChange('all')}
        >
          {t('pb.secondary.allSections')}
        </button>
        {(Object.keys(IMRAD_SECTION_LABELS) as ImradSection[]).map(
          secKey => (
            <button
              key={secKey}
              type="button"
              className={
                sectionFilter === secKey ? 'btn btn-sm btn-primary' : 'btn btn-sm'
              }
              aria-pressed={sectionFilter === secKey}
              onClick={() => onSectionFilterChange(secKey)}
            >
              {t(`pb.section.${secKey}`)}
            </button>
          ),
        )}
      </div>

      <div
        className="form-grid"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9.5rem, 1fr))', gap: '0.55rem' }}
      >
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="phrase-search-input">
            {t('pb.audit.searchLabel')}
          </label>
          <input
            id="phrase-search-input"
            data-testid="phrase-search-input"
            type="text"
            className="input"
            placeholder={t('pb.audit.searchPlaceholder')}
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="filter-language">{t('pb.language')}</label>
          <select
            id="filter-language"
            className="select"
            value={languageFilter}
            onChange={(event) =>
              onLanguageFilterChange(event.target.value as PhraseSearchLanguageFilter)
            }
          >
            <option value="all">{t('pb.audit.allLanguages')}</option>
            <option value="en">{t('pb.audit.en')}</option>
            <option value="tr">{t('pb.audit.tr')}</option>
            <option value="shared">{t('pb.audit.shared')}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-section">{t('pb.section')}</label>
          <select
            id="filter-section"
            className="select"
            value={sectionFilter}
            onChange={(event) =>
              onSectionFilterChange(event.target.value as 'all' | ImradSection)
            }
          >
            <option value="all">{t('pb.secondary.allSections')}</option>
            {(Object.keys(IMRAD_SECTION_LABELS) as ImradSection[]).map(k => (
              <option key={k} value={k}>
                {t(`pb.section.${k}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-function">{t('pb.function')}</label>
          <select
            id="filter-function"
            className="select"
            value={functionFilter}
            onChange={(event) =>
              onFunctionFilterChange(event.target.value as 'all' | RhetoricalFunction)
            }
          >
            <option value="all">{t('pb.audit.allFunctions')}</option>
            {(Object.keys(RHETORICAL_FUNCTION_LABELS) as RhetoricalFunction[]).map(k => (
              <option key={k} value={k}>
                {t(`studio.rhetorical.${k}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-register">{t('pb.register')}</label>
          <select
            id="filter-register"
            className="select"
            value={registerFilter}
            onChange={(event) =>
              onRegisterFilterChange(event.target.value as 'all' | AcademicRegister)
            }
          >
            <option value="all">{t('pb.audit.allRegisters')}</option>
            {(Object.keys(ACADEMIC_REGISTER_LABELS) as AcademicRegister[]).map(k => (
              <option key={k} value={k}>
                {t(`pb.registerLabel.${k}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-kind">{t('pb.kind')}</label>
          <select
            id="filter-kind"
            className="select"
            value={kindFilter}
            onChange={(event) =>
              onKindFilterChange(event.target.value as 'all' | PhraseKind)
            }
          >
            <option value="all">{t('pb.audit.allKinds')}</option>
            <option value="phrase">{t('pb.phrase')}</option>
            <option value="collocation">{t('pb.collocation')}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-role">{t('pb.variantRole')}</label>
          <select
            id="filter-role"
            className="select"
            value={roleFilter}
            onChange={(event) =>
              onRoleFilterChange(event.target.value as 'all' | VariantRole)
            }
          >
            <option value="all">{t('pb.audit.allRoles')}</option>
            <option value="preferred">{t('pb.audit.preferred')}</option>
            <option value="alternative">{t('pb.audit.alternative')}</option>
            <option value="unspecified">{t('pb.audit.unspecified')}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="filter-sort">{t('pb.sort')}</label>
          <select
            id="filter-sort"
            className="select"
            value={sortMode}
            onChange={(event) => onSortModeChange(event.target.value as PhraseSearchSortMode)}
          >
            <option value="alphabetical">{t('pb.audit.alphabetical')}</option>
            <option value="section">{t('pb.audit.bySection')}</option>
            <option value="function">{t('pb.audit.byFunction')}</option>
          </select>
        </div>
      </div>

      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
        <label className="checkbox-row small">
          <input
            type="checkbox"
            data-testid="advisory-folded-search-toggle"
            checked={advisoryFoldedSearch}
            onChange={(event) => onAdvisoryFoldedSearchChange(event.target.checked)}
          />
          <span>
            {t('pb.audit.folded')}
          </span>
        </label>
        <label className="checkbox-row small">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => onIncludeArchivedChange(event.target.checked)}
          />
          <span>{t('pb.audit.includeArchived')}</span>
        </label>
      </div>
    </>
  );
}
