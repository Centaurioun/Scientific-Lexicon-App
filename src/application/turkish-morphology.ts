import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
  AhoCorasickRegisteredMatcher,
} from '@/adapters/matching/registered-matcher';
import { findContainingSectionIndex, type ParsedDocument } from '@/domain/document-input';
import { OccurrenceLimitExceededError, OccurrenceLimitTracker } from '@/domain/processing-limits';
import {
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  type Expression,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';
import {
  compareTurkishSpans,
  TURKISH_LIMITS,
  TURKISH_MORPHOLOGY_POLICY_VERSION,
  type TurkishAnalysisMode,
  type TurkishExactMatch,
  type TurkishMorphologyAnalysisOption,
  type TurkishMorphologyHypothesis,
  type TurkishUnsupportedNotice,
} from '@/domain/turkish-analysis';
import { turkishSurfaceLowercase, type TurkishToken } from './turkish-tokenizer';

export interface TurkishMorphologyRule {
  readonly ruleId: string;
  readonly suffixText: string;
  readonly suffixChain: readonly string[];
  readonly vowelGroup: 'back-any' | 'front-any' | 'back-unrounded' | 'back-rounded' | 'front-unrounded' | 'front-rounded';
  readonly stemEndsInVowel?: boolean;
  readonly stemEndsInVoiceless?: boolean;
  readonly description: string;
}

export const TR_MORPH_RULES: readonly TurkishMorphologyRule[] = Object.freeze([
  // 1. Plural (-lar / -ler)
  {
    ruleId: 'tr-plural-lar',
    suffixText: 'lar',
    suffixChain: ['lar'],
    vowelGroup: 'back-any',
    description: 'Back-vowel plural -lar',
  },
  {
    ruleId: 'tr-plural-ler',
    suffixText: 'ler',
    suffixChain: ['ler'],
    vowelGroup: 'front-any',
    description: 'Front-vowel plural -ler',
  },

  // 2. Plural + Case / Genitive (bounded 2-suffix chains)
  {
    ruleId: 'tr-plural-lar-in',
    suffixText: 'ların',
    suffixChain: ['lar', 'ın'],
    vowelGroup: 'back-any',
    description: 'Plural -lar + back unrounded genitive -ın',
  },
  {
    ruleId: 'tr-plural-ler-in',
    suffixText: 'lerin',
    suffixChain: ['ler', 'in'],
    vowelGroup: 'front-any',
    description: 'Plural -ler + front unrounded genitive -in',
  },
  {
    ruleId: 'tr-plural-lar-da',
    suffixText: 'larda',
    suffixChain: ['lar', 'da'],
    vowelGroup: 'back-any',
    description: 'Plural -lar + locative -da',
  },
  {
    ruleId: 'tr-plural-ler-de',
    suffixText: 'lerde',
    suffixChain: ['ler', 'de'],
    vowelGroup: 'front-any',
    description: 'Plural -ler + locative -de',
  },
  {
    ruleId: 'tr-plural-lar-dan',
    suffixText: 'lardan',
    suffixChain: ['lar', 'dan'],
    vowelGroup: 'back-any',
    description: 'Plural -lar + ablative -dan',
  },
  {
    ruleId: 'tr-plural-ler-den',
    suffixText: 'lerden',
    suffixChain: ['ler', 'den'],
    vowelGroup: 'front-any',
    description: 'Plural -ler + ablative -den',
  },
  {
    ruleId: 'tr-plural-lar-a',
    suffixText: 'lara',
    suffixChain: ['lar', 'a'],
    vowelGroup: 'back-any',
    description: 'Plural -lar + dative -a',
  },
  {
    ruleId: 'tr-plural-ler-e',
    suffixText: 'lere',
    suffixChain: ['ler', 'e'],
    vowelGroup: 'front-any',
    description: 'Plural -ler + dative -e',
  },
  {
    ruleId: 'tr-plural-lar-i',
    suffixText: 'ları',
    suffixChain: ['lar', 'ı'],
    vowelGroup: 'back-any',
    description: 'Plural -lar + accusative/3sg -ı',
  },
  {
    ruleId: 'tr-plural-ler-i',
    suffixText: 'leri',
    suffixChain: ['ler', 'i'],
    vowelGroup: 'front-any',
    description: 'Plural -ler + accusative/3sg -i',
  },

  // 3. Genitive (-(n)ın/in/un/ün)
  {
    ruleId: 'tr-gen-nin',
    suffixText: 'nin',
    suffixChain: ['nin'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem front unrounded genitive -nin',
  },
  {
    ruleId: 'tr-gen-nin-back',
    suffixText: 'nın',
    suffixChain: ['nın'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem back unrounded genitive -nın',
  },
  {
    ruleId: 'tr-gen-nun',
    suffixText: 'nun',
    suffixChain: ['nun'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem back rounded genitive -nun',
  },
  {
    ruleId: 'tr-gen-nün',
    suffixText: 'nün',
    suffixChain: ['nün'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem front rounded genitive -nün',
  },
  {
    ruleId: 'tr-gen-in-back',
    suffixText: 'ın',
    suffixChain: ['ın'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem back unrounded genitive -ın',
  },
  {
    ruleId: 'tr-gen-in-front',
    suffixText: 'in',
    suffixChain: ['in'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem front unrounded genitive -in',
  },
  {
    ruleId: 'tr-gen-un',
    suffixText: 'un',
    suffixChain: ['un'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem back rounded genitive -un',
  },
  {
    ruleId: 'tr-gen-ün',
    suffixText: 'ün',
    suffixChain: ['ün'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem front rounded genitive -ün',
  },

  // 4. Locative (-da/-de/-ta/-te)
  {
    ruleId: 'tr-loc-da',
    suffixText: 'da',
    suffixChain: ['da'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: false,
    description: 'Voiced/vowel stem back locative -da',
  },
  {
    ruleId: 'tr-loc-de',
    suffixText: 'de',
    suffixChain: ['de'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: false,
    description: 'Voiced/vowel stem front locative -de',
  },
  {
    ruleId: 'tr-loc-ta',
    suffixText: 'ta',
    suffixChain: ['ta'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: true,
    description: 'Voiceless-stem back locative -ta',
  },
  {
    ruleId: 'tr-loc-te',
    suffixText: 'te',
    suffixChain: ['te'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: true,
    description: 'Voiceless-stem front locative -te',
  },

  // 5. Ablative (-dan/-den/-tan/-ten)
  {
    ruleId: 'tr-abl-dan',
    suffixText: 'dan',
    suffixChain: ['dan'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: false,
    description: 'Voiced/vowel stem back ablative -dan',
  },
  {
    ruleId: 'tr-abl-den',
    suffixText: 'den',
    suffixChain: ['den'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: false,
    description: 'Voiced/vowel stem front ablative -den',
  },
  {
    ruleId: 'tr-abl-tan',
    suffixText: 'tan',
    suffixChain: ['tan'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: true,
    description: 'Voiceless-stem back ablative -tan',
  },
  {
    ruleId: 'tr-abl-ten',
    suffixText: 'ten',
    suffixChain: ['ten'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: true,
    description: 'Voiceless-stem front ablative -ten',
  },

  // 6. Dative (-(y)a/-(y)e)
  {
    ruleId: 'tr-dat-ya',
    suffixText: 'ya',
    suffixChain: ['ya'],
    vowelGroup: 'back-any',
    stemEndsInVowel: true,
    description: 'Vowel-stem back dative -ya',
  },
  {
    ruleId: 'tr-dat-ye',
    suffixText: 'ye',
    suffixChain: ['ye'],
    vowelGroup: 'front-any',
    stemEndsInVowel: true,
    description: 'Vowel-stem front dative -ye',
  },
  {
    ruleId: 'tr-dat-a',
    suffixText: 'a',
    suffixChain: ['a'],
    vowelGroup: 'back-any',
    stemEndsInVowel: false,
    description: 'Consonant-stem back dative -a',
  },
  {
    ruleId: 'tr-dat-e',
    suffixText: 'e',
    suffixChain: ['e'],
    vowelGroup: 'front-any',
    stemEndsInVowel: false,
    description: 'Consonant-stem front dative -e',
  },

  // 7. Accusative / 3sg possessive (-(s)ı/-(y)ı variants excluded where ambiguous; conservative subset)
  {
    ruleId: 'tr-acc-yı',
    suffixText: 'yı',
    suffixChain: ['yı'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem back unrounded accusative -yı',
  },
  {
    ruleId: 'tr-acc-yi',
    suffixText: 'yi',
    suffixChain: ['yi'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem front unrounded accusative -yi',
  },
  {
    ruleId: 'tr-acc-yu',
    suffixText: 'yu',
    suffixChain: ['yu'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem back rounded accusative -yu',
  },
  {
    ruleId: 'tr-acc-yü',
    suffixText: 'yü',
    suffixChain: ['yü'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: true,
    description: 'Vowel-stem front rounded accusative -yü',
  },
  {
    ruleId: 'tr-acc-ı',
    suffixText: 'ı',
    suffixChain: ['ı'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem back unrounded accusative/3sg -ı',
  },
  {
    ruleId: 'tr-acc-i',
    suffixText: 'i',
    suffixChain: ['i'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem front unrounded accusative/3sg -i',
  },
  {
    ruleId: 'tr-acc-u',
    suffixText: 'u',
    suffixChain: ['u'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem back rounded accusative/3sg -u',
  },
  {
    ruleId: 'tr-acc-ü',
    suffixText: 'ü',
    suffixChain: ['ü'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: false,
    description: 'Consonant-stem front rounded accusative/3sg -ü',
  },
]);

const VOWELS = new Set(['a', 'e', 'ı', 'i', 'o', 'ö', 'u', 'ü']);
const BACK_VOWELS = new Set(['a', 'ı', 'o', 'u']);
const FRONT_VOWELS = new Set(['e', 'i', 'ö', 'ü']);
const BACK_UNROUNDED = new Set(['a', 'ı']);
const BACK_ROUNDED = new Set(['o', 'u']);
const FRONT_UNROUNDED = new Set(['e', 'i']);
const FRONT_ROUNDED = new Set(['ö', 'ü']);
const VOICELESS_CONSONANTS = new Set(['f', 's', 't', 'k', 'ç', 'ş', 'h', 'p']);
const PURE_TR_LEXICAL_TOKEN_RE = /^[A-Za-zÇĞIİÖŞÜçğıöşü]{2,}$/;

interface StemPhonology {
  readonly lastVowel: string;
  readonly endsInVowel: boolean;
  readonly endsInVoiceless: boolean;
}

function inspectStemPhonology(lowerStem: string): StemPhonology | null {
  if (lowerStem.length < 2) return null;
  let lastVowel: string | null = null;
  for (let i = lowerStem.length - 1; i >= 0; i -= 1) {
    if (VOWELS.has(lowerStem[i])) {
      lastVowel = lowerStem[i];
      break;
    }
  }
  if (!lastVowel) return null;
  const lastChar = lowerStem[lowerStem.length - 1];
  return {
    lastVowel,
    endsInVowel: VOWELS.has(lastChar),
    endsInVoiceless: VOICELESS_CONSONANTS.has(lastChar),
  };
}

function ruleMatchesStem(
  lowerStem: string,
  rule: TurkishMorphologyRule,
): 'front-back-verified' | 'consonant-buffer-verified' | null {
  const phon = inspectStemPhonology(lowerStem);
  if (!phon) return null;

  switch (rule.vowelGroup) {
    case 'back-any':
      if (!BACK_VOWELS.has(phon.lastVowel)) return null;
      break;
    case 'front-any':
      if (!FRONT_VOWELS.has(phon.lastVowel)) return null;
      break;
    case 'back-unrounded':
      if (!BACK_UNROUNDED.has(phon.lastVowel)) return null;
      break;
    case 'back-rounded':
      if (!BACK_ROUNDED.has(phon.lastVowel)) return null;
      break;
    case 'front-unrounded':
      if (!FRONT_UNROUNDED.has(phon.lastVowel)) return null;
      break;
    case 'front-rounded':
      if (!FRONT_ROUNDED.has(phon.lastVowel)) return null;
      break;
  }

  if (rule.stemEndsInVowel !== undefined && phon.endsInVowel !== rule.stemEndsInVowel) {
    return null;
  }
  if (
    rule.stemEndsInVoiceless !== undefined &&
    phon.endsInVoiceless !== rule.stemEndsInVoiceless
  ) {
    return null;
  }

  return rule.stemEndsInVowel !== undefined || rule.stemEndsInVoiceless !== undefined
    ? 'consonant-buffer-verified'
    : 'front-back-verified';
}

interface IndexedMorphBase {
  readonly expr: Expression;
  readonly prefixLower: readonly string[];
  readonly lastToken: string;
  readonly lastTokenLower: string;
}

export function selectBoundedTurkishExpressions(
  snapshot: LibrarySnapshot,
  mode: TurkishAnalysisMode,
  includeEnglishExactInMixed: boolean,
  selectedExpressionIds?: readonly string[] | null,
): { selected: readonly Expression[]; excludedCount: number } {
  const allowedIds =
    selectedExpressionIds && selectedExpressionIds.length > 0
      ? new Set(selectedExpressionIds)
      : null;

  const filtered = snapshot.expressions
    .filter((expr) => {
      if (allowedIds && !allowedIds.has(expr.id)) return false;
      if (expr.language.kind === 'shared') return true;
      if (expr.language.kind !== 'language') return false;
      if (expr.language.tag === 'tr') return true;
      if (mode === 'mixed' && includeEnglishExactInMixed) {
        return (
          expr.language.tag === 'en' ||
          expr.language.tag === 'en-US' ||
          expr.language.tag === 'en-GB'
        );
      }
      return false;
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));

  if (filtered.length <= TURKISH_LIMITS.maxSelectedExpressions) {
    return { selected: filtered, excludedCount: 0 };
  }
  return {
    selected: filtered.slice(0, TURKISH_LIMITS.maxSelectedExpressions),
    excludedCount: filtered.length - TURKISH_LIMITS.maxSelectedExpressions,
  };
}

function buildMorphologyIndex(
  expressions: readonly Expression[],
  assertions: LibrarySnapshot['assertions'],
): Map<string, IndexedMorphBase[]> {
  const index = new Map<string, IndexedMorphBase[]>();
  for (const expr of expressions) {
    if (expr.language.kind !== 'language' || expr.language.tag !== 'tr') continue;
    if (isExpressionProtected(expr, assertions)) continue;

    const parts = expr.text.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0 || parts.length > TURKISH_LIMITS.maxTokenNgramWidth) continue;

    const lastToken = parts[parts.length - 1];
    // Never strip scientific codes, numbers, symbols, hyphens, or all-caps acronyms
    if (!PURE_TR_LEXICAL_TOKEN_RE.test(lastToken)) continue;
    if (/^[A-ZÇĞIİÖŞÜ]+$/.test(lastToken)) continue;

    const lastTokenLower = turkishSurfaceLowercase(lastToken);
    if (!inspectStemPhonology(lastTokenLower)) continue;

    const prefixLower = parts.slice(0, -1).map((p) => turkishSurfaceLowercase(p));
    const list = index.get(lastTokenLower) ?? [];
    list.push({
      expr,
      prefixLower,
      lastToken,
      lastTokenLower,
    });
    index.set(lastTokenLower, list);
  }
  return index;
}

function resolveTokenSentenceAndSection(
  start: number,
  end: number,
  tokens: readonly TurkishToken[],
  parsedDocument: ParsedDocument,
): { sectionIndex: number; sentenceId: number } {
  for (const tok of tokens) {
    if (tok.start >= start && tok.start < end) {
      return { sectionIndex: tok.sectionIndex, sentenceId: tok.sentenceId };
    }
  }
  const secIdx = findContainingSectionIndex(start, end, parsedDocument.sections);
  return { sectionIndex: secIdx >= 0 ? secIdx : 0, sentenceId: 0 };
}

export interface AnalyzeTurkishMorphologyInput {
  readonly snapshot: LibrarySnapshot;
  readonly parsedDocument: ParsedDocument;
  readonly tokens: readonly TurkishToken[];
  readonly mode: TurkishAnalysisMode;
  readonly includeMorphologyHypotheses: boolean;
  readonly includeEnglishExactInMixed: boolean;
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly maxOccurrences: number;
  readonly occurrenceTracker?: OccurrenceLimitTracker;
  readonly signal?: AbortSignal;
}

export interface AnalyzeTurkishMorphologyOutput {
  readonly matcherVersion: string;
  readonly selectedExpressionCount: number;
  readonly excludedExpressionCount: number;
  readonly exactMatches: readonly TurkishExactMatch[];
  readonly morphologyHypotheses: readonly TurkishMorphologyHypothesis[];
  readonly unsupportedNotices: readonly TurkishUnsupportedNotice[];
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export async function analyzeTurkishMorphologyAndExact(
  input: AnalyzeTurkishMorphologyInput,
): Promise<AnalyzeTurkishMorphologyOutput> {
  if (input.signal?.aborted) {
    throw new DOMException('Turkish morphology analysis aborted.', 'AbortError');
  }

  const { selected, excludedCount } = selectBoundedTurkishExpressions(
    input.snapshot,
    input.mode,
    input.includeEnglishExactInMixed,
    input.selectedExpressionIds,
  );

  const exprById = new Map<string, Expression>();
  for (const expr of input.snapshot.expressions) {
    exprById.set(expr.id, expr);
  }

  const tracker =
    input.occurrenceTracker ?? new OccurrenceLimitTracker(input.maxOccurrences);
  const matcher = new AhoCorasickRegisteredMatcher();
  const unsupportedNotices: TurkishUnsupportedNotice[] = [];

  const pushUnsupported = (notice: TurkishUnsupportedNotice): void => {
    if (unsupportedNotices.length < TURKISH_LIMITS.maxUnsupportedNotices) {
      unsupportedNotices.push(notice);
    }
  };

  if (excludedCount > 0) {
    pushUnsupported({
      reason: 'excluded-by-expression-cap',
      start: null,
      end: null,
      surface: null,
      message: `${excludedCount} canonical expression(s) exceeded the ${TURKISH_LIMITS.maxSelectedExpressions}-expression scan cap and were excluded.`,
    });
  }

  let incomplete = false;
  let incompleteReason: string | null = null;
  let occurrences: Occurrence[] = [];

  if (selected.length > 0 && input.parsedDocument.text.length > 0) {
    try {
      occurrences = await matcher.match(input.parsedDocument.text, selected, {
        parsedDocument: input.parsedDocument,
        occurrenceTracker: tracker,
        signal: input.signal,
      });
    } catch (err) {
      if (err instanceof OccurrenceLimitExceededError) {
        incomplete = true;
        incompleteReason = `Exact matching reached occurrence limit (${input.maxOccurrences.toLocaleString('en-US')}).`;
      } else {
        throw err;
      }
    }
  }

  const exactBySpan = new Map<string, Occurrence>();
  const exactMatches: TurkishExactMatch[] = [];

  for (const occ of occurrences) {
    exactBySpan.set(`${occ.start}:${occ.end}`, occ);
    const matchedExprs = occ.expressionIds
      .map((id) => exprById.get(id))
      .filter((e): e is Expression => e !== undefined);
    const protectedByAssertion = matchedExprs.some((e) =>
      isExpressionProtected(e, input.snapshot.assertions),
    );
    const languageLabels = Array.from(
      new Set(matchedExprs.map((e) => formatLanguageUse(e.language))),
    ).sort(compareCodeUnits);
    const loc = resolveTokenSentenceAndSection(
      occ.start,
      occ.end,
      input.tokens,
      input.parsedDocument,
    );
    const ambiguous = occ.state === 'ambiguous' || occ.conceptIds.length > 1;

    exactMatches.push({
      id: `trex:${occ.start}:${occ.end}`,
      start: occ.start,
      end: occ.end,
      surface: occ.surface,
      sectionIndex: loc.sectionIndex,
      sentenceId: loc.sentenceId,
      expressionIds: [...occ.expressionIds].sort(compareCodeUnits),
      conceptIds: [...occ.conceptIds].sort(compareCodeUnits),
      resolvedConceptId: occ.resolvedConceptId,
      ambiguous,
      protectedByAssertion,
      languageLabels: languageLabels.length > 0 ? languageLabels : ['shared'],
      rationale: ambiguous
        ? `Exact surface "${occ.surface}" matches ${occ.conceptIds.length} concepts; unresolved homonym preserved.`
        : `Exact canonical surface "${occ.surface}" matched (${languageLabels.join(', ') || 'shared'}).`,
    });
  }

  exactMatches.sort(compareTurkishSpans);

  const morphologyHypotheses: TurkishMorphologyHypothesis[] = [];
  const morphIndex = input.includeMorphologyHypotheses
    ? buildMorphologyIndex(selected, input.snapshot.assertions)
    : new Map<string, IndexedMorphBase[]>();

  if (input.includeMorphologyHypotheses && morphIndex.size === 0) {
    pushUnsupported({
      reason: 'empty-or-no-tr-expressions',
      start: null,
      end: null,
      surface: null,
      message:
        'No eligible unprotected Turkish lexical expressions were present in scope for morphology hypotheses.',
    });
  }

  if (input.includeMorphologyHypotheses && !incomplete) {
    let scanOps = 0;

    for (let tokIdx = 0; tokIdx < input.tokens.length; tokIdx += 1) {
      if (input.signal?.aborted) {
        throw new DOMException('Turkish morphology analysis aborted.', 'AbortError');
      }
      const tok = input.tokens[tokIdx];

      if (tok.tokenClass === 'symbol-apostrophe') {
        pushUnsupported({
          reason: 'symbol-or-numeric-apostrophe',
          start: tok.start,
          end: tok.end,
          surface: tok.surface,
          message: `Scientific symbol/acronym with apostrophe ("${tok.surface}") is never morphologically stripped.`,
        });
        continue;
      }

      if (tok.tokenClass !== 'lexical' && tok.tokenClass !== 'lexical-apostrophe') {
        continue;
      }
      if (tok.isSymbolOrAcronym) continue;

      const matchesForSpan = new Map<
        string,
        {
          start: number;
          end: number;
          analyses: TurkishMorphologyAnalysisOption[];
        }
      >();

      const lowerWord = tok.lowerSurface;
      for (const rule of TR_MORPH_RULES) {
        scanOps += 1;
        if (scanOps > TURKISH_LIMITS.maxScanOpsBudget) {
          incomplete = true;
          incompleteReason = `Turkish morphology scan exceeded bounded operation cap (${TURKISH_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
          break;
        }

        let lowerStem: string | null = null;
        if (tok.tokenClass === 'lexical-apostrophe' && tok.apostropheStem && tok.apostropheSuffix) {
          if (turkishSurfaceLowercase(tok.apostropheSuffix) !== rule.suffixText) continue;
          lowerStem = turkishSurfaceLowercase(tok.apostropheStem);
        } else {
          if (!lowerWord.endsWith(rule.suffixText)) continue;
          lowerStem = lowerWord.slice(0, lowerWord.length - rule.suffixText.length);
        }

        if (!lowerStem || lowerStem.length < 2) continue;
        const candidates = morphIndex.get(lowerStem);
        if (!candidates || candidates.length === 0) continue;

        const harmonyCheck = ruleMatchesStem(lowerStem, rule);
        if (!harmonyCheck) continue;

        for (const base of candidates) {
          const prefixLen = base.prefixLower.length;
          if (tokIdx - prefixLen < 0) continue;

          let prefixMatched = true;
          let spanStart = tok.start;
          for (let p = 0; p < prefixLen; p += 1) {
            const docTok = input.tokens[tokIdx - prefixLen + p];
            if (
              docTok.sectionIndex !== tok.sectionIndex ||
              docTok.sentenceId !== tok.sentenceId ||
              docTok.lowerSurface !== base.prefixLower[p]
            ) {
              prefixMatched = false;
              break;
            }
            if (p === 0) spanStart = docTok.start;
          }
          if (!prefixMatched) continue;

          const spanKey = `${spanStart}:${tok.end}`;
          const existing = matchesForSpan.get(spanKey) ?? {
            start: spanStart,
            end: tok.end,
            analyses: [],
          };
          existing.analyses.push({
            baseExpressionId: base.expr.id,
            baseConceptId: base.expr.conceptId,
            baseText: base.expr.text,
            inflectedLastToken: tok.surface,
            baseLastToken: base.lastToken,
            suffixChain: [...rule.suffixChain],
            ruleId: rule.ruleId,
            harmonyCheck,
          });
          matchesForSpan.set(spanKey, existing);
        }
      }

      if (incomplete) break;

      const sortedSpanEntries = Array.from(matchesForSpan.entries()).sort((a, b) =>
        compareCodeUnits(a[0], b[0]),
      );

      for (const [spanKey, group] of sortedSpanEntries) {
        const rawSurface = input.parsedDocument.text.slice(group.start, group.end);
        const exactOverlap = exactBySpan.get(spanKey);

        // Register span against shared occurrence budget
        try {
          tracker.add(group.start, group.end);
        } catch (err) {
          if (err instanceof OccurrenceLimitExceededError) {
            incomplete = true;
            incompleteReason = `Morphology hypotheses reached occurrence limit (${input.maxOccurrences.toLocaleString('en-US')}).`;
            break;
          }
          throw err;
        }

        const uniqueExprIds = Array.from(
          new Set(group.analyses.map((a) => a.baseExpressionId)),
        ).sort(compareCodeUnits);
        const uniqueConceptIds = Array.from(
          new Set(group.analyses.map((a) => a.baseConceptId)),
        ).sort(compareCodeUnits);
        const sortedAnalyses = [...group.analyses].sort(
          (a, b) =>
            compareCodeUnits(a.baseExpressionId, b.baseExpressionId) ||
            compareCodeUnits(a.ruleId, b.ruleId),
        );
        const ambiguous = uniqueConceptIds.length > 1 || sortedAnalyses.length > 1;
        const primaryRuleSummary = sortedAnalyses
          .map((a) => `"${a.baseText}" + -${a.suffixChain.join('-')}`)
          .join('; ');

        morphologyHypotheses.push({
          id: `trmorph:${group.start}:${group.end}`,
          start: group.start,
          end: group.end,
          surface: rawSurface,
          sectionIndex: tok.sectionIndex,
          sentenceId: tok.sentenceId,
          evidenceKind: 'conservative-suffix-hypothesis',
          advisoryOnly: true,
          policyVersion: TURKISH_MORPHOLOGY_POLICY_VERSION,
          exactRegisteredOverlap: Boolean(exactOverlap),
          exactRegisteredExpressionIds: exactOverlap ? [...exactOverlap.expressionIds] : [],
          possibleBaseExpressionIds: uniqueExprIds,
          possibleBaseConceptIds: uniqueConceptIds,
          analyses: sortedAnalyses,
          ambiguous,
          rationale: exactOverlap
            ? `Exact canonical form already registered on this span; advisory suffix hypothesis also aligns with ${primaryRuleSummary}. Exact identity is preserved.`
            : `Conservative advisory suffix hypothesis: "${rawSurface}" aligns with registered base ${primaryRuleSummary}.`,
        });
      }

      if (incomplete) break;
    }
  }

  morphologyHypotheses.sort(compareTurkishSpans);

  return {
    matcherVersion: AHOCORASICK_TABLE_ADAPTER_VERSION,
    selectedExpressionCount: selected.length,
    excludedExpressionCount: excludedCount,
    exactMatches,
    morphologyHypotheses,
    unsupportedNotices,
    incomplete,
    incompleteReason,
  };
}
