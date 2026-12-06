import { describe, expect, it } from 'vitest';
import { UI_MESSAGES } from '@/features/ui-locale/locale-catalog';
import { QaFindingKindSchema, QaFindingSeveritySchema, QaFindingCategorySchema, QaSectionScopeSchema, QaLanguageSchema, QaCheckCoverageStatusSchema, QaProtectedCoverageStatusSchema } from '@/domain/writing-qa';
import { ImradSectionSchema, EditorialRuleKindSchema, RhetoricalFunctionSchema, AcademicRegisterSchema, PhraseEquivalenceKindSchema } from '@/domain/phrasebank';
import { TurkishUnsupportedReasonSchema, TurkishCheckCoverageSchema, TurkishMorphologyAnalysisOptionSchema } from '@/domain/turkish-analysis';
import { EXPRESSION_ROLES } from '@/domain/schema';
import { SETTINGS_PANEL_KEYS } from '@/features/global-search/global-search-types';
import type { LocalModelInstallStatus, LocalModelRuntimeStatus, LocalModelInstallSourceKind } from '@/features/local-model/local-model-types';
import type { SemanticIndexStatus } from '@/features/semantic-index/semantic-index-types';

// The status families are TypeScript unions rather than runtime schemas.
// Exhaustive records intentionally fail typecheck when a status is added or removed.
const installStatuses = { checking: true, 'not-installed': true, downloading: true, validating: true,
  'files-installed': true, 'repair-required': true, cancelled: true, error: true,
  'unsupported-storage': true, 'metadata-blocked': true } satisfies Record<LocalModelInstallStatus, true>;
const runtimeStatuses = { unloaded: true, loading: true, validating: true, ready: true,
  error: true, cancelled: true, disposed: true } satisfies Record<LocalModelRuntimeStatus, true>;
const modelSources = { 'configured-local-dir': true, 'portable-home-local-dir': true,
  'managed-local-dir': true, 'browser-cache': true, none: true } satisfies Record<LocalModelInstallSourceKind, true>;
const indexStatuses = { disabled: true, checking: true, reconciling: true, building: true,
  ready: true, partial: true, cancelled: true, error: true } satisfies Record<SemanticIndexStatus, true>;

describe('B06B schema-derived dynamic message key contracts', () => {
  const families: readonly (readonly [string, readonly string[]])[] = [
    ['qa.kind.', QaFindingKindSchema.options],
    ['qa.severity.', QaFindingSeveritySchema.options],
    ['qa.category.', QaFindingCategorySchema.options],
    ['qa.sectionLabel.', QaSectionScopeSchema.options],
    ['qa.resultLanguage.', QaLanguageSchema.options],
    ['qa.coverageStatus.', QaCheckCoverageStatusSchema.options],
    ['qa.rationaleCoverage.', QaProtectedCoverageStatusSchema.options],
    ['pb.section.', [...ImradSectionSchema.options, 'all']],
    ['pb.ruleKind.', EditorialRuleKindSchema.options],
    ['pb.ruleOption.', EditorialRuleKindSchema.options],
    ['studio.rhetorical.', RhetoricalFunctionSchema.options],
    ['pb.registerLabel.', AcademicRegisterSchema.options],
    ['pb.equivalenceLabel.', PhraseEquivalenceKindSchema.options],
    ['trResult.notice.', TurkishUnsupportedReasonSchema.options],
    ['trResult.stage.', TurkishCheckCoverageSchema.shape.stage.options],
    ['trResult.status.', TurkishCheckCoverageSchema.shape.status.options],
    ['trResult.harmony.', TurkishMorphologyAnalysisOptionSchema.shape.harmonyCheck.options],
    ['termRole.', EXPRESSION_ROLES],
    ['install.', Object.keys(installStatuses)],
    ['runtime.', Object.keys(runtimeStatuses)],
    ['model.source.', Object.keys(modelSources)],
    ['index.status.', Object.keys(indexStatuses)],
    ['settings.section.', SETTINGS_PANEL_KEYS],
    ['settings.description.', SETTINGS_PANEL_KEYS],
  ];
  for (const [prefix, values] of families) {
    it('covers ' + prefix + ' in both catalogs', () => {
      for (const value of values) {
        const key = prefix + value;
        for (const locale of ['en', 'tr'] as const) {
          const messages: Readonly<Record<string, string>> = UI_MESSAGES[locale];
          expect(Object.prototype.hasOwnProperty.call(messages, key), locale + ':' + key).toBe(true);
          expect(messages[key]?.trim(), locale + ':' + key).toBeTruthy();
        }
      }
    });
  }
});
