import type { ConceptCoverageFlag, ExpressionAdvisoryFlag } from '@/application/quality-inspector';
import { translate } from '@/features/ui-locale/locale-catalog';

type QualityFlag = ConceptCoverageFlag | ExpressionAdvisoryFlag;

/** Search only UI-owned flag labels in both languages. Never normalize stored scientific text. */
export function matchesQualityFlagQuery(flag: QualityFlag, rawQuery: string): boolean {
  const query = rawQuery.trim();
  if (!query) return true;
  if (flag.toLowerCase().includes(query.toLowerCase())) return true;
  return (['en', 'tr'] as const).some(locale =>
    translate(locale, `quality.flag.${flag}`).toLocaleLowerCase(locale)
      .includes(query.toLocaleLowerCase(locale)),
  );
}
