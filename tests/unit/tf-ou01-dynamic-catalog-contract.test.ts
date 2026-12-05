import { describe, expect, it } from 'vitest';
import { UI_MESSAGES } from '@/features/ui-locale/locale-catalog';
import { QaFindingKindSchema, QaFindingSeveritySchema, QaFindingCategorySchema, QaSectionScopeSchema, QaLanguageSchema, QaCheckCoverageStatusSchema, QaProtectedCoverageStatusSchema } from '@/domain/writing-qa';
import { ImradSectionSchema, EditorialRuleKindSchema, RhetoricalFunctionSchema, AcademicRegisterSchema, PhraseEquivalenceKindSchema } from '@/domain/phrasebank';
import { TurkishUnsupportedReasonSchema, TurkishCheckCoverageSchema, TurkishMorphologyAnalysisOptionSchema } from '@/domain/turkish-analysis';
import { EXPRESSION_ROLES } from '@/domain/schema';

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
