'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentDictionaryPackError } from '@/features/ui-locale/controller-notice-copy';
import { ContextualHelp } from '@/components/ContextualHelp';
import { StatusBanner } from '@/components/StatusBanner';

import type { CandidateGrammarMode } from '@/domain/candidate-evidence';
import type { DictionaryPack } from '@/domain/dictionary-pack';
import type { DocumentFormat } from '@/domain/document-input';
import type { RankMode } from '@/domain/ranking';

export interface RankingControlsProps {
  grammarMode: CandidateGrammarMode;
  inputFormat: Exclude<DocumentFormat, 'docx'>;
  rankMode: RankMode;
  groupedView: boolean;
  enableEnglishAdvisoryMorphology?: boolean;
  enableAcademicMarkupExclusion?: boolean;
  dictionaryPack: DictionaryPack | null;
  usePackAsHints: boolean;
  packError: string | null;
  disabled: boolean;
  onGrammarModeChange: (mode: CandidateGrammarMode) => void;
  onRankModeChange: (mode: RankMode) => void;
  onGroupedViewChange: (grouped: boolean) => void;
  onEnableEnglishAdvisoryMorphologyChange?: (enabled: boolean) => void;
  onEnableAcademicMarkupExclusionChange?: (enabled: boolean) => void;
  onDictionaryPackUpload: (file: File) => void;
  onClearDictionaryPack: () => void;
  onUsePackAsHintsChange: (enabled: boolean) => void;
}

export function RankingControls({
  grammarMode,
  inputFormat,
  rankMode,
  groupedView,
  enableEnglishAdvisoryMorphology = false,
  enableAcademicMarkupExclusion = false,
  dictionaryPack,
  usePackAsHints,
  packError,
  disabled,
  onGrammarModeChange,
  onRankModeChange,
  onGroupedViewChange,
  onEnableEnglishAdvisoryMorphologyChange,
  onEnableAcademicMarkupExclusionChange,
  onDictionaryPackUpload,
  onClearDictionaryPack,
  onUsePackAsHintsChange,
}: RankingControlsProps) {
  const { t, locale } = useUiLocale();
  return (
    <section className="panel stack-sm" aria-labelledby="scientific-controls-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">{t('discover.b03.scientificExtractionAndRanking')}</p>
          <h2 id="scientific-controls-heading">{t('discover.b03.grammarRankingAndLocalDictionary')}</h2>
        </div>
        <div className="row-inline">
          <span className="tag">
            {grammarMode === 's1-grammar-1' ? (t('discover.b03.baselineGrammarActive')) : (t('discover.b03.experimentalGrammarActive'))}
          </span>
          <span className="tag tag-amber">{t('discover.b03.docxNotSupported')}</span>
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="grammar-mode-select">{t('discover.b03.candidateGrammarMode')}</label>
          <select
            id="grammar-mode-select"
            className="select"
            value={grammarMode}
            disabled={disabled}
            onChange={(event) => onGrammarModeChange(event.target.value as CandidateGrammarMode)}
          >
            <option value="s1-grammar-1">{t('discover.b03.s1BaselineS1Grammar1')}</option>
            <option value="s2-grammar-2">{t('discover.b03.s2ScientificExperimentalS2Grammar2')}</option>
          </select>
          <span className="muted small">
            {t('discover.b03.switchingGrammarClearsAnyPriorRun')}
          </span>
        </div>

        <div className="field">
          <label htmlFor="rank-mode-select">{t('discover.b03.candidateOrderingRanking')}</label>
          <select
            id="rank-mode-select"
            className="select"
            value={rankMode}
            disabled={disabled}
            onChange={(event) => onRankModeChange(event.target.value as RankMode)}
          >
            <option value="source-order">{t('discover.b03.sourceOrderDocumentOffset')}</option>
            <option value="frequency">{t('discover.b03.rawFrequencyFA')}</option>
            <option value="c-value">{t('discover.b03.canonicalMultiwordCValueUnigramsSeparate')}</option>
          </select>
          <span className="muted small">
            {t('discover.b03.displayOnlySessionRankingShowsRaw')}
          </span>
          <ContextualHelp label={t('discover.b03.aboutCandidateRanking')}
            description={t('discover.b03.frequencyCountsOccurrencesCValueRanks')}
            example={t('discover.b03.examplePeriodontalLigamentAndPeriodontalLigament')}/>
        </div>
      </div>

      <label className="checkbox-row">
        <input
          id="grouped-view-toggle"
          type="checkbox"
          checked={groupedView}
          disabled={disabled}
          onChange={(event) => onGroupedViewChange(event.target.checked)}
        />
        <span>
          {t('ranking.group')}
        </span>
      </label>

      {onEnableEnglishAdvisoryMorphologyChange && (
        <label className="checkbox-row">
          <input
            id="english-advisory-morphology-toggle"
            data-testid="english-advisory-morphology-toggle"
            type="checkbox"
            checked={enableEnglishAdvisoryMorphology}
            disabled={disabled}
            onChange={(event) => onEnableEnglishAdvisoryMorphologyChange(event.target.checked)}
          />
          <span>
            {t('ranking.morph')}
          </span>
        </label>
      )}

      {onEnableAcademicMarkupExclusionChange && inputFormat === 'markdown' && (
        <label className="checkbox-row">
          <input
            id="academic-markdown-exclusion-toggle"
            data-testid="academic-markdown-exclusion-toggle"
            type="checkbox"
            checked={enableAcademicMarkupExclusion}
            disabled={disabled}
            onChange={(event) => onEnableAcademicMarkupExclusionChange(event.target.checked)}
          />
          <span>
            {t('ranking.markdown')}
          </span>
        </label>
      )}

      <div
        className="stack-sm"
        style={{
          paddingTop: '0.75rem',
          borderTop: '1px solid var(--line)',
        }}
      >
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <div className="field field-grow">
            <label htmlFor="dictionary-pack-input">
              {t('ranking.pack')}
            </label>
            <input
              id="dictionary-pack-input"
              type="file"
              accept=".json,application/json"
              className="input"
              disabled={disabled}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) onDictionaryPackUpload(file);
              }}
            />
            <span className="muted small">
              {t('ranking.packBody')}
            </span>
          </div>
          {dictionaryPack && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={disabled}
              onClick={onClearDictionaryPack}
            >
              {t('ranking.clearPack')}
            </button>
          )}
        </div>

        {dictionaryPack && (
          <StatusBanner
            variant="info"
            style={{ marginBottom: 0 }}
            actions={
              <label className="checkbox-row" style={{ marginTop: '0.5rem' }}>
                <input
                  id="pack-discovery-hints-toggle"
                  type="checkbox"
                  checked={usePackAsHints}
                  disabled={disabled}
                  onChange={(event) => onUsePackAsHintsChange(event.target.checked)}
                />
                <span>
                  {t('ranking.packHints')}
                </span>
              </label>
            }
          >
            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>{t('ranking.activePack')}</strong> {dictionaryPack.name}{' '}
                <span className="tag tag-mono">{dictionaryPack.entries.length} {t('ranking.entries')}</span>{' '}
                <span className="tag tag-amber">{t('ranking.unverified')}</span>
              </div>
              <div className="small muted">
                {t('ranking.authority')} {dictionaryPack.source.authority} · {t('ranking.release')}{' '}
                {dictionaryPack.source.release} · {t('ranking.license')} {dictionaryPack.source.license}
              </div>
            </div>
          </StatusBanner>
        )}

        {packError && (
          <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
            {presentDictionaryPackError(locale, packError)}
          </div>
        )}
      </div>
    </section>
  );
}
