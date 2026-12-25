import { isSha256HexDigest } from '@/domain/canonical-audit-ownership';
import {
  formatLanguageUse,
  type ExpressionRole,
  type LanguageTag,
  type LexicalClassKind,
  type StructuredProvenanceRef,
} from '@/domain/schema';
import type { StagingFieldValues } from '@/domain/staging-collections';
import { inferRowLang, toLangUse } from './row-selection';

export interface DerivedCreateExpressionSpec {
  readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
  readonly text: string;
  readonly lang: LanguageTag;
  readonly role: ExpressionRole;
}

export const VALID_EXPRESSION_FIELD_KINDS: readonly ('en-expression' | 'tr-expression' | 'abbreviation')[] = [
  'en-expression',
  'tr-expression',
  'abbreviation',
];

/**
 * Narrow promotion-time symbol matcher derived from the scientific-notation rules
 * while explicitly excluding Turkish prose patterns (`İ`, `\bI[şsçğöüı]`) and
 * non-ASCII exact-group heuristics. Multi-word phrases and prose expressions
 * conservatively default to `'unknown'` per CANONICAL-V2-CONTRACT.md.
 */
const PROMOTION_SCIENTIFIC_SYMBOL_RE =
  /(?:^[a-z]{1,4}\d+[a-z0-9+-]*$|^[A-Z]{1,4}\d+[+-]*$|[+-]{1,2}$|α|β|γ|δ|μ|κ|λ|\bCo\b|\bCO\b|\bp53\b|\bP53\b|\bCD\d+\+{1,2}\b|\bNa\+\/K\+\b|\bIL-\d+[αβγ]?\b|\bTNF-[αβ]\b)/;

export function resolvePromotedExpressionClassKind(text: string): LexicalClassKind {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return 'unknown';
  }
  return PROMOTION_SCIENTIFIC_SYMBOL_RE.test(trimmed) ? 'scientific-symbol' : 'unknown';
}

export function isStagedImportExternalRef(
  ref: unknown,
): ref is StructuredProvenanceRef & {
  readonly origin: 'staged-import';
  readonly fileDigest: string;
  readonly mappingDigest: string;
  readonly rowIndex: number;
  readonly rowId: string;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
} {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return false;
  const r = ref as Record<string, unknown>;
  return (
    r.origin === 'staged-import' &&
    typeof r.fileDigest === 'string' &&
    isSha256HexDigest(r.fileDigest) &&
    typeof r.mappingDigest === 'string' &&
    isSha256HexDigest(r.mappingDigest) &&
    typeof r.rowIndex === 'number' &&
    Number.isInteger(r.rowIndex) &&
    r.rowIndex >= 1 &&
    typeof r.rowId === 'string' &&
    r.rowId.length > 0 &&
    (r.reviewedAction === 'create-new-concept' || r.reviewedAction === 'link-existing-concept')
  );
}

export function deriveExpectedCreateExprSpecs(params: {
  readonly rowWorkingValues: StagingFieldValues;
  readonly enExpression: string | null;
  readonly trExpression: string | null;
  readonly abbreviation: string | null;
}): readonly {
  readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
  readonly text: string;
  readonly lang: LanguageTag;
  readonly role: ExpressionRole;
}[] {
  const rowDefaultLang = inferRowLang(params.rowWorkingValues);
  const candidates: Array<{
    readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
    readonly text: string | null;
    readonly lang: LanguageTag;
    readonly role: ExpressionRole;
  }> =
    rowDefaultLang === 'tr'
      ? [
          {
            fieldKind: 'tr-expression',
            text: params.trExpression,
            lang: 'tr',
            role: 'preferred',
          },
          {
            fieldKind: 'en-expression',
            text: params.enExpression,
            lang: 'en',
            role: 'preferred',
          },
          {
            fieldKind: 'abbreviation',
            text: params.abbreviation,
            lang: 'tr',
            role: 'abbreviation',
          },
        ]
      : [
          {
            fieldKind: 'en-expression',
            text: params.enExpression,
            lang: 'en',
            role: 'preferred',
          },
          {
            fieldKind: 'tr-expression',
            text: params.trExpression,
            lang: 'tr',
            role: 'preferred',
          },
          {
            fieldKind: 'abbreviation',
            text: params.abbreviation,
            lang: 'en',
            role: 'abbreviation',
          },
        ];

  const exprSpecs: Array<{
    readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
    readonly text: string;
    readonly lang: LanguageTag;
    readonly role: ExpressionRole;
  }> = [];
  for (const item of candidates) {
    const clean = item.text?.trim();
    if (!clean) continue;
    const langUse = toLangUse(item.lang);
    const dupWithinConcept = exprSpecs.some(
      (prev) =>
        prev.text === clean &&
        formatLanguageUse(toLangUse(prev.lang)) === formatLanguageUse(langUse),
    );
    if (!dupWithinConcept) {
      exprSpecs.push({
        fieldKind: item.fieldKind,
        text: clean,
        lang: item.lang,
        role: item.role,
      });
    }
  }
  return exprSpecs;
}
