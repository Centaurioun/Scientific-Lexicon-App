import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
  AhoCorasickRegisteredMatcher,
  compileIndex,
  executeCompiledSearch,
  type CompiledIndex,
} from '@/adapters/matching/registered-matcher';
import { findContainingSectionIndex, type ParsedDocument } from '@/domain/document-input';
import { OccurrenceLimitExceededError, OccurrenceLimitTracker } from '@/domain/processing-limits';
import {
  compareCodeUnits,
  activeCanonicalExpressions,
  buildProtectedExpressionIdSet,
  formatLanguageUse,
  type Expression,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';
import {
  assertSnapshotContextBindingMatches,
  canonicalizeSelectedExpressionIds,
  createSnapshotContextBinding,
  PrecomputedContextMismatchError,
  type SnapshotContextBinding,
} from './writing-qa-terminology';
import {
  compareTurkishSpans,
  TURKISH_LIMITS,
  TURKISH_MORPHOLOGY_POLICY_V1,
  TURKISH_MORPHOLOGY_POLICY_V3,
  TURKISH_MORPHOLOGY_POLICY_V2,
  TURKISH_MORPHOLOGY_POLICY_VERSION,
  type TurkishAnalysisMode,
  type TurkishExactMatch,
  type TurkishMorphologyAnalysisOption,
  type TurkishMorphologyHypothesis,
  type TurkishMorphologyPolicyVersion,
  type TurkishUnsupportedNotice,
} from '@/domain/turkish-analysis';
import {
  turkishComparisonKey,
  turkishSurfaceLowercase,
  type TurkishToken,
} from './turkish-tokenizer';

export interface TurkishMorphologyRule {
  readonly ruleId: string;
  readonly suffixText: string;
  readonly suffixChain: readonly string[];
  readonly vowelGroup:
    | 'back-any'
    | 'front-any'
    | 'back-unrounded'
    | 'back-rounded'
    | 'front-unrounded'
    | 'front-rounded';
  readonly stemEndsInVowel?: boolean;
  readonly stemEndsInVoiceless?: boolean;
  readonly startsWithVowel?: boolean;
  readonly requiresPossessiveCompoundStem?: boolean;
  readonly requiresStrip3sgPossessiveForPlural?: boolean;
  readonly minPolicyVersion?: TurkishMorphologyPolicyVersion;
  readonly description: string;
}

export const TR_MORPH_RULES: readonly TurkishMorphologyRule[] = Object.freeze([
  // 1. Plural (-lar / -ler)
  {
    ruleId: 'tr-plural-lar',
    suffixText: 'lar',
    suffixChain: ['lar'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Back-vowel plural -lar',
  },
  {
    ruleId: 'tr-plural-ler',
    suffixText: 'ler',
    suffixChain: ['ler'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Front-vowel plural -ler',
  },

  // 2. Plural + Case / Genitive (bounded 2-suffix chains)
  {
    ruleId: 'tr-plural-lar-in',
    suffixText: 'ların',
    suffixChain: ['lar', 'ın'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Plural -lar + back unrounded genitive -ın',
  },
  {
    ruleId: 'tr-plural-ler-in',
    suffixText: 'lerin',
    suffixChain: ['ler', 'in'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Plural -ler + front unrounded genitive -in',
  },
  {
    ruleId: 'tr-plural-lar-da',
    suffixText: 'larda',
    suffixChain: ['lar', 'da'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Plural -lar + locative -da',
  },
  {
    ruleId: 'tr-plural-ler-de',
    suffixText: 'lerde',
    suffixChain: ['ler', 'de'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Plural -ler + locative -de',
  },
  {
    ruleId: 'tr-plural-lar-dan',
    suffixText: 'lardan',
    suffixChain: ['lar', 'dan'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Plural -lar + ablative -dan',
  },
  {
    ruleId: 'tr-plural-ler-den',
    suffixText: 'lerden',
    suffixChain: ['ler', 'den'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Plural -ler + ablative -den',
  },
  {
    ruleId: 'tr-plural-lar-a',
    suffixText: 'lara',
    suffixChain: ['lar', 'a'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Plural -lar + dative -a',
  },
  {
    ruleId: 'tr-plural-ler-e',
    suffixText: 'lere',
    suffixChain: ['ler', 'e'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Plural -ler + dative -e',
  },
  {
    ruleId: 'tr-plural-lar-i',
    suffixText: 'ları',
    suffixChain: ['lar', 'ı'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    description: 'Plural -lar + accusative/3sg -ı',
  },
  {
    ruleId: 'tr-plural-ler-i',
    suffixText: 'leri',
    suffixChain: ['ler', 'i'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    description: 'Plural -ler + accusative/3sg -i',
  },

  // 2b. Possessive compound plural + pronominal-n oblique cases (tr-morph-v2)
  {
    ruleId: 'tr-comp-plural-lar-i',
    suffixText: 'ları',
    suffixChain: ['lar', 'ı'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural -ları',
  },
  {
    ruleId: 'tr-comp-plural-ler-i',
    suffixText: 'leri',
    suffixChain: ['ler', 'i'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural -leri',
  },
  {
    ruleId: 'tr-comp-plural-lar-inda',
    suffixText: 'larında',
    suffixChain: ['lar', 'ı', 'nda'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n locative -larında',
  },
  {
    ruleId: 'tr-comp-plural-ler-inde',
    suffixText: 'lerinde',
    suffixChain: ['ler', 'i', 'nde'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n locative -lerinde',
  },
  {
    ruleId: 'tr-comp-plural-lar-indan',
    suffixText: 'larından',
    suffixChain: ['lar', 'ı', 'ndan'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n ablative -larından',
  },
  {
    ruleId: 'tr-comp-plural-ler-inden',
    suffixText: 'lerinden',
    suffixChain: ['ler', 'i', 'nden'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n ablative -lerinden',
  },
  {
    ruleId: 'tr-comp-plural-lar-ina',
    suffixText: 'larına',
    suffixChain: ['lar', 'ı', 'na'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n dative -larına',
  },
  {
    ruleId: 'tr-comp-plural-ler-ine',
    suffixText: 'lerine',
    suffixChain: ['ler', 'i', 'ne'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n dative -lerine',
  },
  {
    ruleId: 'tr-comp-plural-lar-inin',
    suffixText: 'larının',
    suffixChain: ['lar', 'ı', 'nın'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + genitive -larının',
  },
  {
    ruleId: 'tr-comp-plural-ler-inin',
    suffixText: 'lerinin',
    suffixChain: ['ler', 'i', 'nin'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + genitive -lerinin',
  },
  {
    ruleId: 'tr-comp-plural-lar-ini',
    suffixText: 'larını',
    suffixChain: ['lar', 'ı', 'nı'],
    vowelGroup: 'back-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n accusative -larını',
  },
  {
    ruleId: 'tr-comp-plural-ler-ini',
    suffixText: 'lerini',
    suffixChain: ['ler', 'i', 'ni'],
    vowelGroup: 'front-any',
    startsWithVowel: false,
    requiresStrip3sgPossessiveForPlural: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound plural + pronominal-n accusative -lerini',
  },

  // 2c. 3sg possessive compound oblique cases with pronominal-n (-nda/-nde, -ndan/-nden, -na/-ne, -nı/-ni/-nu/-nü) (tr-morph-v2)
  {
    ruleId: 'tr-poss-loc-nda',
    suffixText: 'nda',
    suffixChain: ['nda'],
    vowelGroup: 'back-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound back pronominal-n locative -nda',
  },
  {
    ruleId: 'tr-poss-loc-nde',
    suffixText: 'nde',
    suffixChain: ['nde'],
    vowelGroup: 'front-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound front pronominal-n locative -nde',
  },
  {
    ruleId: 'tr-poss-abl-ndan',
    suffixText: 'ndan',
    suffixChain: ['ndan'],
    vowelGroup: 'back-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound back pronominal-n ablative -ndan',
  },
  {
    ruleId: 'tr-poss-abl-nden',
    suffixText: 'nden',
    suffixChain: ['nden'],
    vowelGroup: 'front-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound front pronominal-n ablative -nden',
  },
  {
    ruleId: 'tr-poss-dat-na',
    suffixText: 'na',
    suffixChain: ['na'],
    vowelGroup: 'back-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound back pronominal-n dative -na',
  },
  {
    ruleId: 'tr-poss-dat-ne',
    suffixText: 'ne',
    suffixChain: ['ne'],
    vowelGroup: 'front-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound front pronominal-n dative -ne',
  },
  {
    ruleId: 'tr-poss-acc-nı',
    suffixText: 'nı',
    suffixChain: ['nı'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound back unrounded pronominal-n accusative -nı',
  },
  {
    ruleId: 'tr-poss-acc-ni',
    suffixText: 'ni',
    suffixChain: ['ni'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound front unrounded pronominal-n accusative -ni',
  },
  {
    ruleId: 'tr-poss-acc-nu',
    suffixText: 'nu',
    suffixChain: ['nu'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound back rounded pronominal-n accusative -nu',
  },
  {
    ruleId: 'tr-poss-acc-nü',
    suffixText: 'nü',
    suffixChain: ['nü'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    requiresPossessiveCompoundStem: true,
    minPolicyVersion: TURKISH_MORPHOLOGY_POLICY_V2,
    description: '3sg possessive compound front rounded pronominal-n accusative -nü',
  },

  // 3. Genitive (-(n)ın/in/un/ün)
  {
    ruleId: 'tr-gen-nin',
    suffixText: 'nin',
    suffixChain: ['nin'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem front unrounded genitive -nin',
  },
  {
    ruleId: 'tr-gen-nin-back',
    suffixText: 'nın',
    suffixChain: ['nın'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem back unrounded genitive -nın',
  },
  {
    ruleId: 'tr-gen-nun',
    suffixText: 'nun',
    suffixChain: ['nun'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem back rounded genitive -nun',
  },
  {
    ruleId: 'tr-gen-nün',
    suffixText: 'nün',
    suffixChain: ['nün'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem front rounded genitive -nün',
  },
  {
    ruleId: 'tr-gen-in-back',
    suffixText: 'ın',
    suffixChain: ['ın'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem back unrounded genitive -ın',
  },
  {
    ruleId: 'tr-gen-in-front',
    suffixText: 'in',
    suffixChain: ['in'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem front unrounded genitive -in',
  },
  {
    ruleId: 'tr-gen-un',
    suffixText: 'un',
    suffixChain: ['un'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem back rounded genitive -un',
  },
  {
    ruleId: 'tr-gen-ün',
    suffixText: 'ün',
    suffixChain: ['ün'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem front rounded genitive -ün',
  },

  // 4. Locative (-da/-de/-ta/-te)
  {
    ruleId: 'tr-loc-da',
    suffixText: 'da',
    suffixChain: ['da'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: false,
    startsWithVowel: false,
    description: 'Voiced/vowel stem back locative -da',
  },
  {
    ruleId: 'tr-loc-de',
    suffixText: 'de',
    suffixChain: ['de'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: false,
    startsWithVowel: false,
    description: 'Voiced/vowel stem front locative -de',
  },
  {
    ruleId: 'tr-loc-ta',
    suffixText: 'ta',
    suffixChain: ['ta'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: true,
    startsWithVowel: false,
    description: 'Voiceless-stem back locative -ta',
  },
  {
    ruleId: 'tr-loc-te',
    suffixText: 'te',
    suffixChain: ['te'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: true,
    startsWithVowel: false,
    description: 'Voiceless-stem front locative -te',
  },

  // 5. Ablative (-dan/-den/-tan/-ten)
  {
    ruleId: 'tr-abl-dan',
    suffixText: 'dan',
    suffixChain: ['dan'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: false,
    startsWithVowel: false,
    description: 'Voiced/vowel stem back ablative -dan',
  },
  {
    ruleId: 'tr-abl-den',
    suffixText: 'den',
    suffixChain: ['den'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: false,
    startsWithVowel: false,
    description: 'Voiced/vowel stem front ablative -den',
  },
  {
    ruleId: 'tr-abl-tan',
    suffixText: 'tan',
    suffixChain: ['tan'],
    vowelGroup: 'back-any',
    stemEndsInVoiceless: true,
    startsWithVowel: false,
    description: 'Voiceless-stem back ablative -tan',
  },
  {
    ruleId: 'tr-abl-ten',
    suffixText: 'ten',
    suffixChain: ['ten'],
    vowelGroup: 'front-any',
    stemEndsInVoiceless: true,
    startsWithVowel: false,
    description: 'Voiceless-stem front ablative -ten',
  },

  // 6. Dative (-(y)a/-(y)e)
  {
    ruleId: 'tr-dat-ya',
    suffixText: 'ya',
    suffixChain: ['ya'],
    vowelGroup: 'back-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem back dative -ya',
  },
  {
    ruleId: 'tr-dat-ye',
    suffixText: 'ye',
    suffixChain: ['ye'],
    vowelGroup: 'front-any',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem front dative -ye',
  },
  {
    ruleId: 'tr-dat-a',
    suffixText: 'a',
    suffixChain: ['a'],
    vowelGroup: 'back-any',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem back dative -a',
  },
  {
    ruleId: 'tr-dat-e',
    suffixText: 'e',
    suffixChain: ['e'],
    vowelGroup: 'front-any',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem front dative -e',
  },

  // 7. Accusative / 3sg possessive
  {
    ruleId: 'tr-acc-yı',
    suffixText: 'yı',
    suffixChain: ['yı'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem back unrounded accusative -yı',
  },
  {
    ruleId: 'tr-acc-yi',
    suffixText: 'yi',
    suffixChain: ['yi'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem front unrounded accusative -yi',
  },
  {
    ruleId: 'tr-acc-yu',
    suffixText: 'yu',
    suffixChain: ['yu'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem back rounded accusative -yu',
  },
  {
    ruleId: 'tr-acc-yü',
    suffixText: 'yü',
    suffixChain: ['yü'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: true,
    startsWithVowel: false,
    description: 'Vowel-stem front rounded accusative -yü',
  },
  {
    ruleId: 'tr-acc-ı',
    suffixText: 'ı',
    suffixChain: ['ı'],
    vowelGroup: 'back-unrounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem back unrounded accusative/3sg -ı',
  },
  {
    ruleId: 'tr-acc-i',
    suffixText: 'i',
    suffixChain: ['i'],
    vowelGroup: 'front-unrounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem front unrounded accusative/3sg -i',
  },
  {
    ruleId: 'tr-acc-u',
    suffixText: 'u',
    suffixChain: ['u'],
    vowelGroup: 'back-rounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem back rounded accusative/3sg -u',
  },
  {
    ruleId: 'tr-acc-ü',
    suffixText: 'ü',
    suffixChain: ['ü'],
    vowelGroup: 'front-rounded',
    stemEndsInVowel: false,
    startsWithVowel: true,
    description: 'Consonant-stem front rounded accusative/3sg -ü',
  },
]);

/**
 * Validated allowlist of Turkish nominal stems that undergo consonant softening
 * (p -> b, ç -> c, t -> d, k -> ğ/g) before vowel-initial inflectional suffixes.
 * When a base stem is in this table, vowel-initial suffixes MUST match the softened stem
 * and unsoftened vowel-initial suffix attachments (e.g. *kapaka) are blocked.
 * Non-softening stems (e.g. hukuk, tıp without gemination, süt, et) are deliberately omitted.
 */
export const VALIDATED_TR_CONSONANT_SOFTENING_STEMS: Readonly<Record<string, string>> =
  Object.freeze({
    ilaç: 'ilac',
    kemik: 'kemiğ',
    kapak: 'kapağ',
    ayak: 'ayağ',
    kulak: 'kulağ',
    bacak: 'bacağ',
    parmak: 'parmağ',
    yanak: 'yanağ',
    dudak: 'dudağ',
    damak: 'damağ',
    böbrek: 'böbreğ',
    yürek: 'yüreğ',
    bebek: 'bebeğ',
    köpek: 'köpeğ',
    odak: 'odağ',
    yatak: 'yatağ',
    kabuk: 'kabuğ',
    bozukluk: 'bozukluğ',
    hastalık: 'hastalığ',
    bağışıklık: 'bağışıklığ',
    duyarlılık: 'duyarlılığ',
    kısıtlılık: 'kısıtlılığ',
    kanıt: 'kanıd',
    geçit: 'geçid',
    kesit: 'kesid',
    renk: 'reng',
  });

const VOWELS = new Set(['a', 'e', 'ı', 'i', 'o', 'ö', 'u', 'ü']);
const BACK_VOWELS = new Set(['a', 'ı', 'o', 'u']);
const FRONT_VOWELS = new Set(['e', 'i', 'ö', 'ü']);
const BACK_UNROUNDED = new Set(['a', 'ı']);
const BACK_ROUNDED = new Set(['o', 'u']);
const FRONT_UNROUNDED = new Set(['e', 'i']);
const FRONT_ROUNDED = new Set(['ö', 'ü']);
const VOICELESS_CONSONANTS = new Set(['f', 's', 't', 'k', 'ç', 'ş', 'h', 'p']);
const POSSESSIVE_3SG_VOWELS = new Set(['ı', 'i', 'u', 'ü']);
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

type StemVariantKind =
  | 'direct'
  | 'softened-before-vowel'
  | 'compound-stripped-3sg-for-plural';

interface IndexedMorphBase {
  readonly expr: Expression;
  readonly protectedByAssertion: boolean;
  readonly prefixLower: readonly string[];
  readonly lastToken: string;
  readonly lastTokenLower: string;
  readonly stemKeyLower: string;
  readonly stemVariantKind: StemVariantKind;
  readonly requiresSofteningBeforeVowel: boolean;
  readonly isPossessive3sgEnding: boolean;
}

/**
 * Strips the 3sg possessive marker -(s)I from the head noun of a multiword Turkish noun compound
 * (e.g. "bağışıklık sistemi" -> "sistem", "hücre kültürü" -> "kültür", "diş minesi" -> "mine")
 * so plural compound inflections ("bağışıklık sistemleri", "hücre kültürlerinde") can be recognized.
 */
function deriveStrippedPossessiveCompoundStem(
  lastTokenLower: string,
  tokenCount: number,
): string | null {
  if (tokenCount < 2 || lastTokenLower.length < 4) return null;
  if (
    lastTokenLower.endsWith('sı') ||
    lastTokenLower.endsWith('si') ||
    lastTokenLower.endsWith('su') ||
    lastTokenLower.endsWith('sü')
  ) {
    const candidate = lastTokenLower.slice(0, -2);
    const phon = inspectStemPhonology(candidate);
    if (phon && phon.endsInVowel) {
      return candidate;
    }
  }
  const lastChar = lastTokenLower[lastTokenLower.length - 1];
  if (POSSESSIVE_3SG_VOWELS.has(lastChar)) {
    const candidate = lastTokenLower.slice(0, -1);
    const phon = inspectStemPhonology(candidate);
    if (phon && !phon.endsInVowel) {
      return candidate;
    }
  }
  return null;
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

  const filtered = activeCanonicalExpressions(snapshot)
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
  protectedExprIds: ReadonlySet<string>,
  policyVersion: TurkishMorphologyPolicyVersion,
): Map<string, IndexedMorphBase[]> {
  const index = new Map<string, IndexedMorphBase[]>();
  const isV2 = policyVersion !== TURKISH_MORPHOLOGY_POLICY_V1;
  const isV3 = policyVersion === TURKISH_MORPHOLOGY_POLICY_V3;
  const isModern = isV2 || isV3;

  const addEntry = (key: string, entry: IndexedMorphBase) => {
    const list = index.get(key) ?? [];
    list.push(entry);
    index.set(key, list);
  };

  for (const expr of expressions) {
    if (expr.language.kind !== 'language' || expr.language.tag !== 'tr') continue;
    const isProtected = protectedExprIds.has(expr.id);
    // In legacy tr-morph-v1, protected expressions were skipped; in tr-morph-v2, protected
    // Turkish expressions participate in read-only morphology recognition with protectedByAssertion=true.
    if (!isModern && isProtected) continue;

    const parts = expr.text.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0 || parts.length > TURKISH_LIMITS.maxTokenNgramWidth) continue;

    const lastToken = parts[parts.length - 1];
    const lastTokenNfc = lastToken.normalize('NFC');
    // Never strip scientific codes, numbers, symbols, hyphens, or all-caps acronyms
    if (!PURE_TR_LEXICAL_TOKEN_RE.test(lastTokenNfc)) continue;
    if (/^[A-ZÇĞIİÖŞÜ]+$/.test(lastTokenNfc)) continue;

    const lastTokenLower = turkishComparisonKey(lastTokenNfc);
    if (!inspectStemPhonology(lastTokenLower)) continue;

    const prefixLower = parts.slice(0, -1).map((p) => turkishComparisonKey(p));
    const softenedStem = isModern ? VALIDATED_TR_CONSONANT_SOFTENING_STEMS[lastTokenLower] : undefined;
    const lastChar = lastTokenLower[lastTokenLower.length - 1];
    const isCompound = expr.lexicalMetadata.classKind === 'tr-possessive-3sg-compound';
    const isPossessive3sgEnding =
      POSSESSIVE_3SG_VOWELS.has(lastChar) && (!isV3 || isCompound);

    addEntry(lastTokenLower, {
      expr,
      protectedByAssertion: isProtected,
      prefixLower,
      lastToken,
      lastTokenLower,
      stemKeyLower: lastTokenLower,
      stemVariantKind: 'direct',
      requiresSofteningBeforeVowel: Boolean(softenedStem),
      isPossessive3sgEnding,
    });

    if (isModern && softenedStem) {
      addEntry(softenedStem, {
        expr,
        protectedByAssertion: isProtected,
        prefixLower,
        lastToken,
        lastTokenLower,
        stemKeyLower: softenedStem,
        stemVariantKind: 'softened-before-vowel',
        requiresSofteningBeforeVowel: false,
        isPossessive3sgEnding: false,
      });
    }

    if (!isV3 || isCompound) {
      const strippedPluralStem = deriveStrippedPossessiveCompoundStem(
        lastTokenLower,
        parts.length,
      );
      if (strippedPluralStem) {
        addEntry(strippedPluralStem, {
          expr,
          protectedByAssertion: isProtected,
          prefixLower,
          lastToken,
          lastTokenLower,
          stemKeyLower: strippedPluralStem,
          stemVariantKind: 'compound-stripped-3sg-for-plural',
          requiresSofteningBeforeVowel: false,
          isPossessive3sgEnding: false,
        });
      }
    }

    if (isV3 && expr.lexicalMetadata.classKind === 'tr-softening-stem') {
      for (const alternate of expr.lexicalMetadata.allowlistedAlternates) {
        const alternateParts = alternate.trim().split(/\s+/).filter(Boolean);
        if (alternateParts.length !== parts.length) continue;
        const alternateLast = turkishComparisonKey(alternateParts.at(-1) ?? '');
        if (!PURE_TR_LEXICAL_TOKEN_RE.test(alternateLast)) continue;
        addEntry(alternateLast, {
          expr,
          protectedByAssertion: isProtected,
          prefixLower: alternateParts.slice(0, -1).map(turkishComparisonKey),
          lastToken: alternateParts.at(-1) ?? '',
          lastTokenLower: alternateLast,
          stemKeyLower: alternateLast,
          stemVariantKind: 'softened-before-vowel',
          requiresSofteningBeforeVowel: false,
          isPossessive3sgEnding: false,
        });
      }
    }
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

export interface TurkishMorphologyContext {
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly mode: TurkishAnalysisMode;
  readonly includeEnglishExactInMixed: boolean;
  readonly includeMorphologyHypotheses: boolean;
  readonly morphologyPolicyVersion: TurkishMorphologyPolicyVersion;
  readonly selected: readonly Expression[];
  readonly excludedCount: number;
  readonly exprById: ReadonlyMap<string, Expression>;
  readonly protectedExprIds: ReadonlySet<string>;
  readonly compiledIndex: CompiledIndex | null;
  readonly morphIndex: ReadonlyMap<string, readonly IndexedMorphBase[]>;
}

interface TurkishMorphologyContextBinding {
  readonly snapshot: SnapshotContextBinding;
  readonly selectionKey: string;
  readonly mode: TurkishAnalysisMode;
  readonly includeEnglishExactInMixed: boolean;
  readonly includeMorphologyHypotheses: boolean;
  readonly morphologyPolicyVersion: TurkishMorphologyPolicyVersion;
}

const turkishMorphologyContextBindings = new WeakMap<
  TurkishMorphologyContext,
  TurkishMorphologyContextBinding
>();

function assertTurkishMorphologyContextMatches(
  ctx: TurkishMorphologyContext,
  input: AnalyzeTurkishMorphologyInput,
  policyVersion: TurkishMorphologyPolicyVersion,
): void {
  const binding = turkishMorphologyContextBindings.get(ctx);
  if (!binding) {
    throw new PrecomputedContextMismatchError(
      'Unrecognized TurkishMorphologyContext: precomputed context must be created by prepareTurkishMorphologyContext.',
    );
  }
  assertSnapshotContextBindingMatches(binding.snapshot, input.snapshot, 'TurkishMorphologyContext');
  const expectedSelectionKey = canonicalizeSelectedExpressionIds(input.selectedExpressionIds);
  if (binding.selectionKey !== expectedSelectionKey) {
    throw new PrecomputedContextMismatchError(
      'TurkishMorphologyContext selectedExpressionIds do not match the requested selection.',
    );
  }
  if (binding.mode !== input.mode) {
    throw new PrecomputedContextMismatchError(
      `TurkishMorphologyContext mode mismatch (context="${binding.mode}", requested="${input.mode}").`,
    );
  }
  if (binding.includeEnglishExactInMixed !== input.includeEnglishExactInMixed) {
    throw new PrecomputedContextMismatchError(
      `TurkishMorphologyContext includeEnglishExactInMixed mismatch (context=${binding.includeEnglishExactInMixed}, requested=${input.includeEnglishExactInMixed}).`,
    );
  }
  if (binding.includeMorphologyHypotheses !== input.includeMorphologyHypotheses) {
    throw new PrecomputedContextMismatchError(
      `TurkishMorphologyContext includeMorphologyHypotheses mismatch (context=${binding.includeMorphologyHypotheses}, requested=${input.includeMorphologyHypotheses}).`,
    );
  }
  if (binding.morphologyPolicyVersion !== policyVersion) {
    throw new PrecomputedContextMismatchError(
      `TurkishMorphologyContext morphologyPolicyVersion mismatch (context="${binding.morphologyPolicyVersion}", requested="${policyVersion}").`,
    );
  }
}

export function prepareTurkishMorphologyContext(input: {
  readonly snapshot: LibrarySnapshot;
  readonly mode: TurkishAnalysisMode;
  readonly includeMorphologyHypotheses: boolean;
  readonly includeEnglishExactInMixed: boolean;
  readonly morphologyPolicyVersion?: TurkishMorphologyPolicyVersion;
  readonly selectedExpressionIds?: readonly string[] | null;
}): TurkishMorphologyContext {
  const policyVersion: TurkishMorphologyPolicyVersion =
    input.morphologyPolicyVersion ?? TURKISH_MORPHOLOGY_POLICY_VERSION;
  const { selected, excludedCount } = selectBoundedTurkishExpressions(
    input.snapshot,
    input.mode,
    input.includeEnglishExactInMixed,
    input.selectedExpressionIds,
  );

  const exprById = new Map<string, Expression>();
  for (const expr of selected) {
    exprById.set(expr.id, expr);
  }

  const protectedExprIds = buildProtectedExpressionIdSet(selected, input.snapshot.assertions);
  const compiledIndex = selected.length > 0 ? compileIndex(selected) : null;
  const morphIndex = input.includeMorphologyHypotheses
    ? buildMorphologyIndex(selected, protectedExprIds, policyVersion)
    : new Map<string, IndexedMorphBase[]>();

  const context: TurkishMorphologyContext = {
    libraryGeneration: input.snapshot.libraryGeneration,
    libraryRevision: input.snapshot.libraryRevision,
    mode: input.mode,
    includeEnglishExactInMixed: input.includeEnglishExactInMixed,
    includeMorphologyHypotheses: input.includeMorphologyHypotheses,
    morphologyPolicyVersion: policyVersion,
    selected,
    excludedCount,
    exprById,
    protectedExprIds,
    compiledIndex,
    morphIndex,
  };
  turkishMorphologyContextBindings.set(context, {
    snapshot: createSnapshotContextBinding(input.snapshot),
    selectionKey: canonicalizeSelectedExpressionIds(input.selectedExpressionIds),
    mode: input.mode,
    includeEnglishExactInMixed: input.includeEnglishExactInMixed,
    includeMorphologyHypotheses: input.includeMorphologyHypotheses,
    morphologyPolicyVersion: policyVersion,
  });
  return context;
}

export interface AnalyzeTurkishMorphologyInput {
  readonly snapshot: LibrarySnapshot;
  readonly parsedDocument: ParsedDocument;
  readonly tokens: readonly TurkishToken[];
  readonly mode: TurkishAnalysisMode;
  readonly includeMorphologyHypotheses: boolean;
  readonly includeEnglishExactInMixed: boolean;
  readonly morphologyPolicyVersion?: TurkishMorphologyPolicyVersion;
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly maxOccurrences: number;
  readonly occurrenceTracker?: OccurrenceLimitTracker;
  readonly precomputedContext?: TurkishMorphologyContext;
  readonly signal?: AbortSignal;
}

export interface AnalyzeTurkishMorphologyOutput {
  readonly matcherVersion: string;
  readonly morphologyPolicyVersion: TurkishMorphologyPolicyVersion;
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

  const policyVersion: TurkishMorphologyPolicyVersion =
    input.morphologyPolicyVersion ?? TURKISH_MORPHOLOGY_POLICY_VERSION;
  const isV2 = policyVersion !== TURKISH_MORPHOLOGY_POLICY_V1;

  const precomputed = input.precomputedContext;
  let selected: readonly Expression[];
  let excludedCount: number;
  let exprById: ReadonlyMap<string, Expression>;
  let protectedExprIds: ReadonlySet<string>;

  if (precomputed) {
    assertTurkishMorphologyContextMatches(precomputed, input, policyVersion);
    selected = precomputed.selected;
    excludedCount = precomputed.excludedCount;
    exprById = precomputed.exprById;
    protectedExprIds = precomputed.protectedExprIds;
  } else {
    const selection = selectBoundedTurkishExpressions(
      input.snapshot,
      input.mode,
      input.includeEnglishExactInMixed,
      input.selectedExpressionIds,
    );
    selected = selection.selected;
    excludedCount = selection.excludedCount;
    const byId = new Map<string, Expression>();
    for (const expr of selected) {
      byId.set(expr.id, expr);
    }
    exprById = byId;
    protectedExprIds = buildProtectedExpressionIdSet(selected, input.snapshot.assertions);
  }

  const tracker =
    input.occurrenceTracker ?? new OccurrenceLimitTracker(input.maxOccurrences);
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
      if (precomputed?.compiledIndex) {
        occurrences = await executeCompiledSearch(
          input.parsedDocument.text,
          precomputed.compiledIndex,
          {
            parsedDocument: input.parsedDocument,
            occurrenceTracker: tracker,
            signal: input.signal,
          },
        );
      } else {
        const matcher = new AhoCorasickRegisteredMatcher();
        occurrences = await matcher.match(input.parsedDocument.text, selected, {
          parsedDocument: input.parsedDocument,
          occurrenceTracker: tracker,
          signal: input.signal,
        });
      }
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
    const protectedByAssertion = matchedExprs.some((e) => protectedExprIds.has(e.id));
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
  const morphIndex = !input.includeMorphologyHypotheses
    ? new Map<string, readonly IndexedMorphBase[]>()
    : precomputed &&
        precomputed.includeMorphologyHypotheses &&
        precomputed.morphologyPolicyVersion === policyVersion
      ? precomputed.morphIndex
      : buildMorphologyIndex(selected, protectedExprIds, policyVersion);

  if (input.includeMorphologyHypotheses && morphIndex.size === 0) {
    pushUnsupported({
      reason: 'empty-or-no-tr-expressions',
      start: null,
      end: null,
      surface: null,
      message:
        'No eligible Turkish lexical expressions were present in scope for morphology hypotheses.',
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
          hasProtectedBase: boolean;
        }
      >();

      const lowerWord = turkishComparisonKey(tok.surface);
      for (const rule of TR_MORPH_RULES) {
        if (rule.minPolicyVersion === TURKISH_MORPHOLOGY_POLICY_V2 && !isV2) {
          continue;
        }
        scanOps += 1;
        if (scanOps > TURKISH_LIMITS.maxScanOpsBudget) {
          incomplete = true;
          incompleteReason = `Turkish morphology scan exceeded bounded operation cap (${TURKISH_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
          break;
        }

        let lowerStem: string | null = null;
        if (tok.tokenClass === 'lexical-apostrophe' && tok.apostropheStem && tok.apostropheSuffix) {
          if (turkishComparisonKey(tok.apostropheSuffix) !== rule.suffixText) continue;
          lowerStem = turkishComparisonKey(tok.apostropheStem);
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
          // Enforce stem variant constraints:
          // 1. Softened stem variants ONLY accept vowel-initial suffixes
          if (base.stemVariantKind === 'softened-before-vowel' && !rule.startsWithVowel) {
            continue;
          }
          // 2. Direct stems that require consonant softening before vowels MUST NOT accept unsoftened vowel-initial suffixes (e.g. *kapaka blocked)
          if (
            base.stemVariantKind === 'direct' &&
            base.requiresSofteningBeforeVowel &&
            rule.startsWithVowel
          ) {
            continue;
          }
          // 3. Stripped 3sg possessive compound stems ONLY accept compound plural rules (-lArI / -lArIndA / etc.)
          if (
            base.stemVariantKind === 'compound-stripped-3sg-for-plural' &&
            !rule.requiresStrip3sgPossessiveForPlural
          ) {
            continue;
          }
          if (
            rule.requiresStrip3sgPossessiveForPlural &&
            base.stemVariantKind !== 'compound-stripped-3sg-for-plural'
          ) {
            continue;
          }
          // 4. Pronominal-n oblique compound rules (-nda/-nde, -ndan/-nden, -na/-ne, -nı/-ni/-nu/-nü) ONLY apply to stems ending in 3sg possessive vowel -(s)ı/i/u/ü
          if (rule.requiresPossessiveCompoundStem && !base.isPossessive3sgEnding) {
            continue;
          }

          const prefixLen = base.prefixLower.length;
          if (tokIdx - prefixLen < 0) continue;

          let prefixMatched = true;
          let spanStart = tok.start;
          for (let p = 0; p < prefixLen; p += 1) {
            const docTok = input.tokens[tokIdx - prefixLen + p];
            if (
              docTok.sectionIndex !== tok.sectionIndex ||
              docTok.sentenceId !== tok.sentenceId ||
              turkishComparisonKey(docTok.surface) !== base.prefixLower[p]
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
            hasProtectedBase: false,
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
          if (base.protectedByAssertion) {
            existing.hasProtectedBase = true;
          }
          matchesForSpan.set(spanKey, existing);
        }
      }

      if (incomplete) break;

      const sortedSpanEntries = Array.from(matchesForSpan.entries()).sort((a, b) =>
        compareCodeUnits(a[0], b[0]),
      );

      for (const [spanKey, group] of sortedSpanEntries) {
        const rawSurface = input.parsedDocument.text.slice(group.start, group.end);
        if (
          policyVersion === TURKISH_MORPHOLOGY_POLICY_V3 &&
          group.analyses.some((analysis) =>
            (exprById.get(analysis.baseExpressionId)?.lexicalMetadata.blockedForms ?? []).some(
              (form) => turkishComparisonKey(form) === turkishComparisonKey(rawSurface),
            ),
          )
        ) {
          continue;
        }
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
          policyVersion,
          exactRegisteredOverlap: Boolean(exactOverlap),
          exactRegisteredExpressionIds: exactOverlap ? [...exactOverlap.expressionIds] : [],
          possibleBaseExpressionIds: uniqueExprIds,
          possibleBaseConceptIds: uniqueConceptIds,
          analyses: sortedAnalyses,
          ambiguous,
          protectedByAssertion: group.hasProtectedBase,
          rationale: exactOverlap
            ? `Exact canonical form already registered on this span; advisory suffix hypothesis also aligns with ${primaryRuleSummary}. Exact identity is preserved.`
            : group.hasProtectedBase
              ? `Conservative advisory suffix hypothesis: "${rawSurface}" aligns with protected user-confirmed base ${primaryRuleSummary} (read-only recognition; protected base is never auto-rewritten).`
              : `Conservative advisory suffix hypothesis: "${rawSurface}" aligns with registered base ${primaryRuleSummary}.`,
        });
      }

      if (incomplete) break;
    }
  }

  morphologyHypotheses.sort(compareTurkishSpans);

  return {
    matcherVersion: AHOCORASICK_TABLE_ADAPTER_VERSION,
    morphologyPolicyVersion: policyVersion,
    selectedExpressionCount: selected.length,
    excludedExpressionCount: excludedCount,
    exactMatches,
    morphologyHypotheses,
    unsupportedNotices,
    incomplete,
    incompleteReason,
  };
}
