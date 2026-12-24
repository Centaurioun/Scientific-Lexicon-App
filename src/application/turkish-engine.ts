import { AHOCORASICK_TABLE_ADAPTER_VERSION } from '@/adapters/matching/registered-matcher';
import { OccurrenceLimitTracker } from '@/domain/processing-limits';
import {
  activeCanonicalExpressions,
  buildActiveTextAssertionsByExpressionId,
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtectedByIndex,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  computeTurkishInputDigest,
  parseTurkishAnalysisRequest,
  parseTurkishAnalysisResult,
  TURKISH_ANALYSIS_ENGINE_VERSION,
  TURKISH_ANALYSIS_SCHEMA_VERSION,
  TURKISH_DISCOVERY_POLICY_VERSION,
  TURKISH_LIMITS,
  TURKISH_MORPHOLOGY_POLICY_VERSION,
  TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE,
  type TurkishAnalysisMode,
  type TurkishAnalysisRequest,
  type TurkishAnalysisResult,
  type TurkishCheckCoverage,
  type TurkishDocumentFormat,
  type TurkishScopedGlossaryItem,
} from '@/domain/turkish-analysis';
import {
  combineAndRankTurkishSpans,
  discoverTurkishUnknownCandidates,
} from './turkish-discovery';
import { analyzeTurkishMorphologyAndExact } from './turkish-morphology';
import { parseTurkishDocument, tokenizeTurkishDocument } from './turkish-tokenizer';

export interface RunTurkishAnalysisInput {
  readonly request: TurkishAnalysisRequest;
  readonly snapshot: LibrarySnapshot | null;
  readonly analyzedAt?: string;
  readonly signal?: AbortSignal;
}

const DEFAULT_TR_LIMITATIONS: readonly string[] = Object.freeze([
  'Sınırlı deterministik yüzey ve son ek buluşsal analizi; tam Türkçe biçimbirim çözümleyici (Zemberek/TRmorph), kök bulucu veya POS etiketleyici değildir.',
  'Kök ünlü daralması/ünsüz yumuşaması kuralsız sözcükler, yapım ekleri ve uzun ek zincirleri kapsam dışıdır; yanlış negatifler beklenir.',
  'İleri bilimsel semboller (p53, CD4+, HLA-B27) ve kesme işaretli semboller (p53\'ün) hiçbir zaman ekten arındırılmaz.',
  'Oturum içi ve salt okunurdur; kanonik kütüphaneye otomatik yazma yapılmaz (G4 NOT READY, G5 NOT ESTABLISHED).',
]);

export async function runTurkishAnalysis(
  input: RunTurkishAnalysisInput,
): Promise<TurkishAnalysisResult> {
  if (input.signal?.aborted) {
    throw new DOMException('Turkish analysis aborted.', 'AbortError');
  }

  const req = parseTurkishAnalysisRequest(input.request);
  const inputDigest = await computeTurkishInputDigest(req);
  const analyzedAt = input.analyzedAt ?? new Date().toISOString();

  const parsedDocument = parseTurkishDocument(req.text, req.format, {
    enableAcademicMarkupExclusion: req.enableAcademicMarkupExclusion,
  });
  const tokOut = tokenizeTurkishDocument(parsedDocument, {
    maxTokens: TURKISH_LIMITS.maxTokensScanned,
    signal: input.signal,
  });

  const tracker = new OccurrenceLimitTracker(req.maxOccurrences);
  const coverage: TurkishCheckCoverage[] = [
    {
      stage: 'tokenizer',
      status: tokOut.incomplete ? 'incomplete' : 'executed',
      itemCount: tokOut.tokens.length,
      summary: `${tokOut.tokens.length} yüzey belirteci ayrıştırıldı (Markdown kod/bağlantı aralıkları ve bölünmüş surrogate çiftleri korundu).`,
    },
  ];

  let incomplete = tokOut.incomplete;
  let incompleteReason: string | null = tokOut.incompleteReason;
  let matcherVersion: string = AHOCORASICK_TABLE_ADAPTER_VERSION;
  let selectedExpressionCount = 0;
  let excludedExpressionCount = 0;

  let exactMatches: Awaited<ReturnType<typeof analyzeTurkishMorphologyAndExact>>['exactMatches'] = [];
  let morphologyHypotheses: Awaited<ReturnType<typeof analyzeTurkishMorphologyAndExact>>['morphologyHypotheses'] = [];
  const unsupportedNotices: Array<
    Awaited<ReturnType<typeof analyzeTurkishMorphologyAndExact>>['unsupportedNotices'][number]
  > = [];

  const resolvedMorphologyPolicyVersion =
    req.morphologyPolicyVersion ?? TURKISH_MORPHOLOGY_POLICY_VERSION;

  if (input.snapshot && !incomplete) {
    const morphOut = await analyzeTurkishMorphologyAndExact({
      snapshot: input.snapshot,
      parsedDocument,
      tokens: tokOut.tokens,
      mode: req.mode,
      includeMorphologyHypotheses: req.includeMorphologyHypotheses,
      includeEnglishExactInMixed: req.includeEnglishExactInMixed,
      morphologyPolicyVersion: resolvedMorphologyPolicyVersion,
      selectedExpressionIds: req.selectedExpressionIds,
      maxOccurrences: req.maxOccurrences,
      occurrenceTracker: tracker,
      signal: input.signal,
    });
    matcherVersion = morphOut.matcherVersion;
    selectedExpressionCount = morphOut.selectedExpressionCount;
    excludedExpressionCount = morphOut.excludedExpressionCount;
    exactMatches = morphOut.exactMatches;
    morphologyHypotheses = morphOut.morphologyHypotheses;
    unsupportedNotices.push(...morphOut.unsupportedNotices);

    if (morphOut.incomplete) {
      incomplete = true;
      incompleteReason = incompleteReason ?? morphOut.incompleteReason;
    }

    coverage.push({
      stage: 'exact-matcher',
      status: morphOut.incomplete ? 'incomplete' : 'executed',
      itemCount: exactMatches.length,
      summary: `${selectedExpressionCount} kanonik ifade tarandı (${excludedExpressionCount} üst sınır dışı), ${exactMatches.length} kesin eşleşme bulundu.`,
    });
    coverage.push({
      stage: 'morphology-heuristic',
      status: !req.includeMorphologyHypotheses
        ? 'skipped'
        : morphOut.incomplete
          ? 'incomplete'
          : 'executed',
      itemCount: morphologyHypotheses.length,
      summary: req.includeMorphologyHypotheses
        ? `${morphologyHypotheses.length} sınırlı Türkçe çekim eki hipotezi üretildi (yalnızca Türkçe sözlüksel kökler).`
        : 'Kullanıcı tarafından devre dışı bırakıldı.',
    });
  } else {
    coverage.push({
      stage: 'exact-matcher',
      status: input.snapshot === null ? 'not-applicable' : 'skipped',
      itemCount: 0,
      summary:
        input.snapshot === null
          ? 'Kanonik sözlük yüklenmedi (boş sözlük modu).'
          : 'Belirteç üst sınırına ulaşıldığı için atlandı.',
    });
    coverage.push({
      stage: 'morphology-heuristic',
      status: !req.includeMorphologyHypotheses
        ? 'skipped'
        : input.snapshot === null
          ? 'not-applicable'
          : 'skipped',
      itemCount: 0,
      summary:
        input.snapshot === null
          ? 'Biçimbilimsel hipotez için kanonik Türkçe ifade bulunamadı.'
          : 'Kullanıcı veya sınır nedeniyle atlandı.',
    });
  }

  let unknownCandidates: ReturnType<typeof discoverTurkishUnknownCandidates>['unknownCandidates'] = [];
  if (req.includeUnknownDiscovery && !incomplete) {
    const existingSpanKeys = new Set<string>([
      ...exactMatches.map((m) => `${m.start}:${m.end}`),
      ...morphologyHypotheses.map((h) => `${h.start}:${h.end}`),
    ]);
    const discOut = discoverTurkishUnknownCandidates({
      parsedDocument,
      tokens: tokOut.tokens,
      mode: req.mode,
      existingSpanKeys,
      maxOccurrences: req.maxOccurrences,
      occurrenceTracker: tracker,
      signal: input.signal,
    });
    unknownCandidates = discOut.unknownCandidates;
    if (discOut.incomplete) {
      incomplete = true;
      incompleteReason = incompleteReason ?? discOut.incompleteReason;
    }
    coverage.push({
      stage: 'unknown-discovery',
      status: discOut.incomplete ? 'incomplete' : 'executed',
      itemCount: unknownCandidates.length,
      summary: `${unknownCandidates.length} yeni yüzey adayı (≤5 belirteç) betimleyici sıklık/sıra ile listelendi.`,
    });
  } else {
    coverage.push({
      stage: 'unknown-discovery',
      status: req.includeUnknownDiscovery ? 'incomplete' : 'skipped',
      itemCount: 0,
      summary: req.includeUnknownDiscovery
        ? 'Önceki aşamada işlem veya öğe üst sınırına ulaşıldığı için atlandı.'
        : 'Kullanıcı tarafından devre dışı bırakıldı.',
    });
  }

  const combinedSpans = combineAndRankTurkishSpans({
    exactMatches,
    morphologyHypotheses,
    unknownCandidates,
  });

  // Scoped glossary containing ONLY concepts observed via exact match or morphology hypothesis
  const scopedGlossary: TurkishScopedGlossaryItem[] = [];
  if (input.snapshot) {
    const exprsByConcept = new Map<string, Expression[]>();
    for (const expr of activeCanonicalExpressions(input.snapshot)) {
      const bucket = exprsByConcept.get(expr.conceptId) ?? [];
      bucket.push(expr);
      exprsByConcept.set(expr.conceptId, bucket);
    }

    const exactSurfacesByConcept = new Map<string, Set<string>>();
    const hypSurfacesByConcept = new Map<string, Set<string>>();
    const observedConceptIds = new Set<string>();

    for (const m of exactMatches) {
      for (const cid of m.conceptIds) {
        observedConceptIds.add(cid);
        const set = exactSurfacesByConcept.get(cid) ?? new Set<string>();
        set.add(m.surface);
        exactSurfacesByConcept.set(cid, set);
      }
    }
    for (const h of morphologyHypotheses) {
      for (const cid of h.possibleBaseConceptIds) {
        observedConceptIds.add(cid);
        const set = hypSurfacesByConcept.get(cid) ?? new Set<string>();
        set.add(h.surface);
        hypSurfacesByConcept.set(cid, set);
      }
    }

    const activeTextAssertions = buildActiveTextAssertionsByExpressionId(input.snapshot.assertions);
    for (const conceptId of Array.from(observedConceptIds).sort(compareCodeUnits)) {
      const registered = (exprsByConcept.get(conceptId) ?? [])
        .slice()
        .sort((a, b) => compareCodeUnits(a.id, b.id));
      scopedGlossary.push({
        conceptId,
        exactSurfacesObserved: Array.from(
          exactSurfacesByConcept.get(conceptId) ?? [],
        ).sort(compareCodeUnits),
        hypothesisSurfacesObserved: Array.from(
          hypSurfacesByConcept.get(conceptId) ?? [],
        ).sort(compareCodeUnits),
        expressions: registered.map((e) => ({
          expressionId: e.id,
          text: e.text,
          languageLabel: formatLanguageUse(e.language),
          role: e.role,
          protectedByAssertion: isExpressionProtectedByIndex(e, activeTextAssertions),
        })),
      });
    }
  }

  const limitations = [...DEFAULT_TR_LIMITATIONS];
  if (excludedExpressionCount > 0) {
    limitations.push(
      `Seçilen kanonik ifade sayısı ${TURKISH_LIMITS.maxSelectedExpressions} üst sınırını aştığı için ${excludedExpressionCount} ifade kapsam dışı bırakıldı.`,
    );
  }
  if (incomplete && incompleteReason) {
    limitations.push(`Eksik sonuç uyarısı: ${incompleteReason}`);
  }

  return parseTurkishAnalysisResult({
    schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
    engineVersion: TURKISH_ANALYSIS_ENGINE_VERSION,
    parserVersion: parsedDocument.parserVersion,
    matcherVersion,
    morphologyPolicyVersion: resolvedMorphologyPolicyVersion,
    discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
    analyzedAt,
    mode: req.mode,
    format: req.format,
    includeMorphologyHypotheses: req.includeMorphologyHypotheses,
    includeUnknownDiscovery: req.includeUnknownDiscovery,
    includeEnglishExactInMixed: req.includeEnglishExactInMixed,
    libraryRevision: req.libraryRevision,
    selectedExpressionCount,
    excludedExpressionCount,
    inputDigest,
    occurrenceBudget: req.maxOccurrences,
    uniqueSpanCount: combinedSpans.length,
    incomplete,
    incompleteReason,
    coverage,
    exactMatches,
    morphologyHypotheses,
    unknownCandidates,
    combinedSpans,
    unsupportedNotices: unsupportedNotices.slice(0, TURKISH_LIMITS.maxUnsupportedNotices),
    scopedGlossary,
    limitations,
    noAccuracyClaimDisclosure: TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE,
  });
}

export interface ExactVsMorphologyComparisonInput {
  readonly snapshot: LibrarySnapshot;
  readonly text: string;
  readonly mode: TurkishAnalysisMode;
  readonly format: TurkishDocumentFormat;
  readonly expectedMatchedSurfaces: readonly string[];
  readonly expectedNegativeSurfaces?: readonly string[];
}

export interface ExactVsMorphologyComparisonReport {
  readonly exactOnlyCount: number;
  readonly exactPlusMorphologyCount: number;
  readonly exactOnlySurfaces: readonly string[];
  readonly additionalHypotheses: readonly string[];
  readonly expectedMatchedCount: number;
  readonly matchedExpectedCount: number;
  readonly falseNegatives: readonly string[];
  readonly falsePositivesFromExpectedNegatives: readonly string[];
  readonly notG5ValidityClaim: string;
}

export async function compareExactVsMorphologyOnFixture(
  input: ExactVsMorphologyComparisonInput,
): Promise<ExactVsMorphologyComparisonReport> {
  const fixedNow = '2026-12-01T00:00:00.000Z';
  const baseReq = {
    schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
    mode: input.mode,
    format: input.format,
    text: input.text,
    includeUnknownDiscovery: false,
    includeEnglishExactInMixed: input.mode === 'mixed',
    libraryRevision: input.snapshot.libraryRevision,
    selectedExpressionIds: null,
    maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
  };

  const exactOnly = await runTurkishAnalysis({
    request: { ...baseReq, includeMorphologyHypotheses: false },
    snapshot: input.snapshot,
    analyzedAt: fixedNow,
  });

  const withMorph = await runTurkishAnalysis({
    request: { ...baseReq, includeMorphologyHypotheses: true },
    snapshot: input.snapshot,
    analyzedAt: fixedNow,
  });

  const exactOnlySurfaces = exactOnly.exactMatches.map((m) => m.surface);
  const additionalHypotheses = withMorph.morphologyHypotheses.map((h) => h.surface);
  const observedAll = new Set([...exactOnlySurfaces, ...additionalHypotheses]);

  const falseNegatives = input.expectedMatchedSurfaces.filter((s) => !observedAll.has(s));
  const matchedExpectedCount = input.expectedMatchedSurfaces.length - falseNegatives.length;
  const falsePositivesFromExpectedNegatives = (input.expectedNegativeSurfaces ?? []).filter((s) =>
    observedAll.has(s),
  );

  return {
    exactOnlyCount: exactOnly.exactMatches.length,
    exactPlusMorphologyCount: withMorph.exactMatches.length + withMorph.morphologyHypotheses.length,
    exactOnlySurfaces,
    additionalHypotheses,
    expectedMatchedCount: input.expectedMatchedSurfaces.length,
    matchedExpectedCount,
    falseNegatives,
    falsePositivesFromExpectedNegatives,
    notG5ValidityClaim:
      'Synthetic fixture engineering comparison only; does NOT establish G5 linguistic or scientific validity.',
  };
}
