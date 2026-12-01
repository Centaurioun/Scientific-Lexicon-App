# 02 — Functional, Engineering, and Integrity Findings (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Scope:** Traceable material findings discovered through first-principles source inspection across all 93 source files in `src/` and 88 test files in `tests/`. Every finding includes a stable ID (`F-01` through `F-15`), evidence status, severity, affected user job, exact file/symbol/line references, deterministic code-path trace, root cause analysis, why existing tests missed it, and concrete remediation options.

---

## 1. Executive Summary of Material Findings

Despite achieving 265/265 passing tests in the historical native qualification suite (`1a141d8`), independent first-principles code inspection uncovered **15 material findings** (including **3 High-severity functional defects** and **6 Medium-severity linguistic/QA/integrity defects**) that escaped existing unit and E2E test oracles because the synthetic tests exercised narrow happy-path sequences or synthetic fixtures tailored to the implementation's assumptions:

| Finding ID | Title | Severity | Evidence Status | Primary Affected Module(s) |
|---|---|---|---|---|
| **F-01** | Extraction Stale-on-First-Write Lockout & Unreachable Retained-Source Span Provenance in UI | **High** | `CONFIRMED-SOURCE` | `src/features/extraction/ExtractionWorkspace.tsx`, `CandidateTable.tsx` |
| **F-02** | Turkish Morphology Index Excludes All User-Confirmed (`Protected`) Canonical Expressions | **High** | `CONFIRMED-SOURCE` | `src/application/turkish-morphology.ts` |
| **F-03** | Turkish Morphology Table Fails on Compound Noun Pronominal-`n` Case Inflections, Compound Plurals, and Stem Softening | **High** | `CONFIRMED-SOURCE` | `src/application/turkish-morphology.ts` |
| **F-04** | WP06 Bilingual Paired EN/TR Consistency QA Uses Exact Literal Matching Only, Emitting False Warnings on Inflected Turkish Targets | **Medium** | `CONFIRMED-SOURCE` | `src/application/writing-qa-bilingual.ts`, `writing-qa-terminology.ts` |
| **F-05** | WP06 Editorial Rules With `caseSensitive: false` Silently Revert to Case-Sensitive Matching for Turkish and Non-ASCII Rules | **Medium** | `CONFIRMED-SOURCE` | `src/application/writing-qa-editorial.ts`, `synthetic-phrasebank-sample.ts` |
| **F-06** | Single-Document Writing QA Section-Scope Trap: `declaredSection: 'all'` Silently Skips All Section-Specific Rules & Lacks Markdown Heading Segmentation | **Medium** | `CONFIRMED-SOURCE` | `src/application/writing-qa-editorial.ts`, `writing-qa-engine.ts` |
| **F-07** | Writing QA and Turkish Analysis 1,000-Expression Cap Truncates by Random UUID Order, Splitting Concept Translation Pairs | **Medium** | `CONFIRMED-SOURCE` | `src/application/writing-qa-terminology.ts`, `turkish-morphology.ts` |
| **F-08** | Shared International Scientific Symbols (`language.kind === 'shared'`) Misclassified as Missing Both EN and TR in Quality Inspector and Enrichment | **Medium** | `CONFIRMED-SOURCE` | `src/application/quality-inspector.ts`, `enrichment-tasks.ts` |
| **F-09** | Turkish Case-Folding Bug (`.toLowerCase()`) and Character-Substring Nesting Bug in WP05 Phrasebank Discovery | **Medium** | `CONFIRMED-SOURCE` | `src/application/phrasebank-discovery.ts` |
| **F-10** | Host-Locale Non-Determinism (`.localeCompare()`) and Formula Trigger Prefix Mismatch in Library Quality Inspector | **Low** | `CONFIRMED-SOURCE` | `src/application/quality-inspector.ts` |
| **F-11** | Canonical Schema v1 Rigidity: No Concept Label/Definition/Domain, No Delete/Merge/Move/Unconfirm Operations, and Irreversible Typo Lock-In | **High** | `CONFIRMED-SOURCE` | `src/domain/schema.ts`, `src/domain/changes.ts`, `src/application/library.ts` |
| **F-12** | Empty-Only Backup Restore Trap: `restoreEmpty` Requires `Rev 0` Database, But UI Provides No Database Reset/Clear Action | **Medium** | `CONFIRMED-SOURCE` | `src/adapters/storage/dexie-library.ts`, `src/features/exchange/BackupPanel.tsx` |
| **F-13** | Provenance Erasure on Staged Import (WP03) and Enrichment Commit (WP04): All External Entries Recorded as `kind: 'manual', source: null` | **Medium** | `CONFIRMED-SOURCE` | `src/application/import-planner.ts`, `enrichment-planner.ts`, `src/domain/schema.ts` |
| **F-14** | WP05 Phrasebank & Editorial Session Silo, Missing Delete/Edit Operations, and 200k-Char Portable File Cap Dead-End | **Medium** | `CONFIRMED-SOURCE` | `src/domain/phrasebank.ts`, `phrasebank-portable.ts`, `phrasebank-session.ts` |
| **F-15** | Navigation Fragmentation (WP04–WP07 Hidden from `AppHeader` and Home Page) & Concept-View Search Hiding Sibling Translations in `/library` | **Medium** | `CONFIRMED-SOURCE` | `src/components/AppHeader.tsx`, `src/app/page.tsx`, `src/features/library/ExpressionList.tsx` |

---

## 2. Detailed Traceable Findings (`F-01` – `F-15`)

### Finding `F-01`: Extraction Stale-on-First-Write Lockout & Unreachable Retained-Source Span Provenance in UI

- **Affected User Job & Impact:** Extracting and curating multiple terminology candidates from a scientific document, or linking extracted terms to a locally retained source document with exact UTF-16 span provenance (`{ documentId, runId, start, end }`).
- **Severity:** **High**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* A user who analyzes a document in `/extraction` should be able to review and accept multiple candidates across the document without re-running NLP analysis after every single click, and a user who explicitly retains the source document locally (`Retain source locally`) should be able to create concepts or link expressions that record durable span provenance pointing to that retained document and run.
  - *Actual:*
    1. Accepting **even a single candidate** (`Create concept` or `Link form`) increments `snapshot.libraryRevision` from `R` to `R + 1`, while `run.libraryRevision` remains `R`. This immediately flips `runIsStale` to `true`, which disables **all** `Create concept`, `Link form`, and `Retain source locally` buttons across the entire table (`disabled={staleWarning}`) and forces the user to click `Analyze locally` again (wiping out all session `rejectedIds` and `sessionResolvedMap` selections!).
    2. Even worse, durable source span provenance (`provenance.source = { documentId, runId, start, end }`) is **100% unreachable through the UI**:
       - Before retaining the document, `retainedRunLink` is `null`, so `activeRetainedSourceFor(occ)` returns `null` (`provenance.source: null`).
       - When the user clicks `Retain source locally` and approves the `retainDocument` batch, `snapshot.libraryRevision` increments from `R` to `R + 1`.
       - Although `onCommitted` sets `setRetainedRunLink({ runId: run.id, documentId: docId })`, `runIsStale` (`run.libraryRevision !== snapshot.libraryRevision`) simultaneously becomes `true`, **disabling every `Create concept` and `Link form` button in `CandidateTable`**!
       - If the user then clicks `Analyze locally` as instructed by the banner (*"Re-run Analyze locally before committing further candidate actions"*), `handleAnalyze()` executes `setRetainedRunLink(null)` (line 366) and generates a brand-new `run.id` (line 397), permanently severing the link to the retained document!
- **Exact Source Locations:**
  - `src/features/extraction/ExtractionWorkspace.tsx:495`:
    ```ts
    const runIsStale = Boolean(run && snapshot && run.libraryRevision !== snapshot.libraryRevision);
    ```
  - `src/features/extraction/ExtractionWorkspace.tsx:366, 397`:
    ```ts
    setRetainedRunLink(null);
    // ...
    id: crypto.randomUUID(),
    ```
  - `src/features/extraction/ExtractionWorkspace.tsx:542-554`:
    ```ts
    const activeRetainedSourceFor = (occ: ExtractedOccurrence): SourceSpanRef | null => {
      if (!run || !retainedRunLink || retainedRunLink.runId !== run.id || !snapshot) {
        return null;
      }
      // ...
    ```
  - `src/features/extraction/ExtractionWorkspace.tsx:660-704` (`handleRetainSource`)
  - `src/features/extraction/CandidateTable.tsx:504, 522, 651` (`disabled={staleWarning}`)
- **Why Existing Tests Missed It (`Test Oracle Forensics`):**
  - `tests/unit/retention.test.ts:71-128` manually constructed a single domain-level `ChangePayload` containing both `retainDocument` and `createConcept` in the same `ops` array (`ops: [retainDocumentOp, createConceptOp]`), bypassing `ExtractionWorkspace.tsx`.
  - `tests/e2e/retention.spec.ts:19-49` created a concept in session-only mode (`provenance.source: null`), reloaded the page, retained a document, and then immediately tested *deleting* the retained document — never attempting to create a concept or link an expression *after* retaining the document in the UI!
- **Remediation Alternatives:**
  1. **Option A (Recommended — Same-Session Optimistic Run Revision Refresh & Occurrence Re-classification):** When a commit originates from the active `ExtractionWorkspace` session (`handleCreateConcept`, `handleLinkForm`, `handleRetainSource`) and no external revision drift occurred (`nextSnapshot.libraryRevision === run.libraryRevision + 1`), update the in-memory `run` in place: advance `run.libraryRevision` to `nextSnapshot.libraryRevision` and re-classify matching surface occurrences in `run.occurrences` against `nextSnapshot` while preserving `run.id`, `retainedRunLink`, `rejectedIds`, and `sessionResolvedMap`.
  2. **Option B (Multi-Candidate Staged Review Queue + Atomic Batch Commit):** Allow users to stage multiple candidate actions (`Create concept`, `Link form`, plus optional `Retain source locally`) into a single review queue during the extraction session and commit them atomically in one `ChangePayload` batch (matching how `tests/unit/retention.test.ts` models `retainDocument` + `createConcept`).
  - *Combining Option A and Option B* eliminates both the single-click stale lockout and the unreachable provenance bug while making batch extraction curation 5–10× faster.

---

### Finding `F-02`: Turkish Morphology Index Excludes All User-Confirmed (`Protected`) Canonical Expressions

- **Affected User Job & Impact:** Detecting inflected occurrences of curated, verified Turkish terms in `/turkish` (WP07).
- **Severity:** **High**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* Confirming a Turkish canonical expression in `/library` (`kind: 'user-confirmed'`, which marks the expression as authoritative/protected against accidental overwrite) should **never** stop `/turkish` from recognizing inflected morphological forms of that term in a document. Read-only morphological analysis does not mutate or replace the canonical expression.
  - *Actual:* `buildMorphologyIndex` in `src/application/turkish-morphology.ts` explicitly skips any expression where `isExpressionProtected(expr, assertions)` is `true`! Thus, the moment a terminologist confirms a Turkish term in `/library` (e.g., confirming `"periodontal bağ"` or `"kök hücre"`), `/turkish` becomes completely blind to all inflected forms of that term (`"periodontal bağın"`, `"periodontal bağlarda"`, `"kök hücrelerin"`).
- **Exact Source Locations:**
  - `src/application/turkish-morphology.ts:484-496`:
    ```ts
    for (const expr of scopedExpressions) {
      if (!expressionEligibleForMode(expr.language, mode, false)) continue;
      if (expr.language.kind === 'shared') continue;
      if (expr.language.kind === 'language' && expr.language.tag !== 'tr') continue;
      // Protected canonical expressions must never be morphological guess bases that override exactness
      if (isExpressionProtected(expr, assertions)) continue;
    ```
- **Root Cause & Why Existing Tests Missed It:**
  - The author of WP07 misapplied the WP06 rule ("never suggest an editorial replacement over a protected canonical span in document text") to WP07's morphology base index. In WP07, generating a read-only morphology hypothesis (`"periodontal bağın"` -> base `"periodontal bağ"`) does not mutate or overwrite the canonical expression; moreover, exact matches are already tracked separately in `exactMatches` with `exactRegisteredOverlap` flags.
  - Existing unit and E2E tests (`tests/unit/turkish-morphology.test.ts:106-117`, `src/domain/synthetic-turkish-fixtures.ts:127-138`) only placed a `user-confirmed` assertion on `p53` (`language: { kind: 'shared' }`), leaving all Turkish (`tr`) expressions unconfirmed in the test fixtures.
- **Remediation:**
  - Remove `if (isExpressionProtected(expr, assertions)) continue;` from `buildMorphologyIndex` (`src/application/turkish-morphology.ts:489`), and instead propagate `protectedByAssertion: isExpressionProtected(expr, assertions)` onto `MorphBaseEntry` / `TurkishMorphologyDerivation` so the UI and scoped glossary can badge hypotheses derived from user-confirmed canonical terms.

---

### Finding `F-03`: Turkish Morphology Table Fails on Compound Noun Pronominal-`n` Case Inflections, Compound Plurals, and Stem Softening

- **Affected User Job & Impact:** Analyzing real or realistic synthetic Turkish scientific prose containing multi-word Turkish technical terms (which are overwhelmingly 3rd-person possessive noun compounds) or consonant-final stems undergoing k/p/ç/t softening.
- **Severity:** **High**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* In Turkish biomedical and academic terminology, the vast majority of multi-word terms are indefinite noun compounds (*belirtisiz isim tamlaması*) whose head noun carries the 3rd-person possessive suffix `-(s)ı / -(s)i / -(s)u / -(s)ü` in their canonical citation form — including terms present in TermForge's own synthetic fixtures such as `"sitokin fırtınası"` (`src/domain/synthetic-writing-qa-fixtures.ts:74`), `"bağışıklık sistemi"`, `"akış sitometrisi"`, `"hücre kültürü"`, `"gen ifadesi"`, and `"tümör nekroz faktörü"`. When inflected for locative, ablative, dative, or accusative case in Turkish grammar, a pronominal buffer `'n'` (*zamir n'si*) is mandatory between the possessive vowel and the case suffix:
    - Locative: `"sitokin fırtınasında"` (`+nda`), `"bağışıklık sisteminde"` (`+nde`)
    - Ablative: `"sitokin fırtınasından"` (`+ndan`), `"bağışıklık sisteminden"` (`+nden`)
    - Dative: `"sitokin fırtınasına"` (`+na`), `"bağışıklık sistemine"` (`+ne`)
    - Accusative: `"sitokin fırtınasını"` (`+nı`), `"bağışıklık sistemini"` (`+ni`), `"tümör nekroz faktörünü"` (`+nü`)
    - Compound plural: `"bağışıklık sistemleri"` (where `-ler-` precedes `-i`, replacing citation `-i` with `-leri`).
  - *Actual:* `TR_MORPH_RULES` (`src/application/turkish-morphology.ts:37-360`) defines **only** `-da/-de`, `-dan/-den`, `-ya/-ye`, and `-yı/-yi/-yu/-yü` for vowel-final stems. Because stripping `-da` from `"sitokin fırtınasında"` leaves `"sitokin fırtınasın"` (which does not match `"sitokin fırtınası"`), `tr-morph-v1` misses **100% of locative, ablative, dative, and accusative inflections of Turkish compound terms** (only genitive `-nın/-nin/-nun/-nün` works by coincidence because standard genitive after a vowel uses buffer `n`!). Additionally, stem-final voiceless stop softening (`p→b, ç→c, t→d, k→ğ`, e.g., `"kronik enflamatuvar yanıt"` -> `"kronik enflamatuvar yanıtın"` vs `"ilaç"` -> `"ilacın"`, `"kapak"` -> `"kapağın"`) and compound plural placement (`-ları/-leri` on `-(s)ı/i` compounds) are completely unhandled.
- **Exact Source Locations:**
  - `src/application/turkish-morphology.ts:37-360` (`TR_MORPH_RULES` — 30 rules; lacks `-nda/-nde`, `-ndan/-nden`, `-na/-ne`, `-nı/-ni/-nu/-nü`).
- **Why Existing Tests Missed It:**
  - `src/domain/synthetic-turkish-fixtures.ts:36-125` only tested adjective+noun terms with bare root heads (`"periodontal bağ"`, `"kök hücre"`) for morphological inflection, while its compound term `"kronik enflamatuvar yanıt"` ends in a bare root `"yanıt"`.
- **Remediation:**
  1. Add deterministic pronominal-`n` oblique case rules (`tr-loc-nda`, `tr-loc-nde`, `tr-abl-ndan`, `tr-abl-nden`, `tr-dat-na`, `tr-dat-ne`, `tr-acc-ni-back`, `tr-acc-ni-front`, `tr-acc-nu-back`, `tr-acc-nu-front`) gated on vowel-final (`ı/i/u/ü`) base stems with strict 2-way/4-way vowel harmony.
  2. Add bounded compound-possessive plural alternation rules (matching observed surface ending in `-ları/-leri` + optional case against registered multi-word base ending in `-(s)ı/-(s)i/-(s)u/-(s)ü`) and bounded stem-final consonant softening alternation (`p↔b`, `ç↔c`, `t↔d`, `k↔ğ`) verified against the closed finite set of registered Turkish base forms in `MorphBaseIndex`.

---

### Finding `F-04`: WP06 Bilingual Paired EN/TR Consistency QA Uses Exact Literal Matching Only, Emitting False Warnings on Inflected Turkish Targets

- **Affected User Job & Impact:** Running paired EN↔TR translation consistency checks in `/writing-qa` (`bilingual-pair` mode).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* When an English source segment contains `"cytokine storm"` and the paired Turkish target segment translates it grammatically as `"sitokin fırtınasında"` or `"sitokin fırtınasının"`, bilingual QA should recognize that the concept's preferred Turkish equivalent (`"sitokin fırtınası"`) is present in inflected form (or classify it as an advisory morphological match) rather than raising a high-visibility `warning` (`bilingual-missing-target-term`).
  - *Actual:* `runBilingualConsistencyQaCheck` (`src/application/writing-qa-bilingual.ts:285-299`) invokes `runTerminologyQaCheck` on both the source and target segments. `runTerminologyQaCheck` uses `AhoCorasickRegisteredMatcher` (exact literal UTF-16 surface matching only). Because Turkish is an agglutinative language where technical nouns in real sentences almost always carry case or plural suffixes, any inflected Turkish translation fails exact matching and triggers a false-positive `bilingual-missing-target-term` warning!
- **Exact Source Locations:**
  - `src/application/writing-qa-bilingual.ts:285-299, 446-486`
- **Why Existing Tests Missed It:**
  - In `src/domain/synthetic-writing-qa-fixtures.ts:195-218`, the paired EN/TR fixture carefully placed `"tümör nekroz faktörü alfa"` in its exact uninflected nominative citation form in `pair-01` (`"Başlangıçtaki tümör nekroz faktörü alfa düzeyleri..."`), avoiding any Turkish suffix on the target term.
- **Remediation:**
  - When `targetLanguage === 'tr'` (or `sourceLanguage === 'tr'`) and a concept has no exact target match in the segment, run WP07's deterministic `analyzeTurkishMorphologyAndExact` (with `F-02` and `F-03` fixed) on the Turkish segment text. If a conservative morphology hypothesis matches a registered Turkish expression of the same `conceptId`, suppress `bilingual-missing-target-term` (and optionally emit an `info` finding `bilingual-inflected-target-term` showing the observed inflected surface and suffix chain).

---

### Finding `F-05`: WP06 Editorial Rules With `caseSensitive: false` Silently Revert to Case-Sensitive Matching for Turkish and Non-ASCII Rules

- **Affected User Job & Impact:** Auditing Turkish manuscripts against WP05 editorial rules with `caseSensitive: false` (such as the built-in Turkish rule `syn-rule-tr-pref-05` targeting `"limitasyon"` -> `"kısıtlılık"`).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* When an editorial rule is authored with `caseSensitive: false` and `language: { kind: 'language', tag: 'tr' }`, matching in `/writing-qa` should use Turkish-aware lowercase folding (`turkishSurfaceLowercase`: `İ→i`, `I→ı`, plus standard Unicode lowercase for `Ç, Ğ, Ö, Ş, Ü`) so that a rule with `literalTarget: "limitasyon"` matches sentence-initial `"Limitasyon"` in a Turkish document.
  - *Actual:* `src/application/writing-qa-editorial.ts:297-299` contains:
    ```ts
    const useAsciiInsensitive =
      !rule.caseSensitive &&
      input.language !== 'tr' &&
      PURE_ASCII_PATTERN.test(rule.literalTarget);
    ```
    Whenever `input.language === 'tr'` (or `literalTarget` contains any non-ASCII character like `ş, ı, ğ, ö, ü, ç`), `useAsciiInsensitive` is forced to `false` and the matcher performs strict case-sensitive comparison (`haystack = rawText`, `needle = rule.literalTarget`)!
  - Furthermore, in `src/domain/synthetic-phrasebank-sample.ts:414-428`, the project's own built-in synthetic Turkish rule `syn-rule-tr-pref-05` has `language: { kind: 'language', tag: 'tr' }`, `literalTarget: 'limitasyon'`, and `caseSensitive: false` — which is dead configuration because `input.language !== 'tr'` disables case-insensitivity for all Turkish audits!
  - Conversely, `src/application/editorial-profiles.ts:92` (`literalsCollide`) uses JavaScript's locale-blind `.toLowerCase()` whenever `!a.caseSensitive || !b.caseSensitive`, even for Turkish rules (`'İ'.toLowerCase() === 'i\u0307'`).
- **Exact Source Locations:**
  - `src/application/writing-qa-editorial.ts:297-302`
  - `src/domain/synthetic-phrasebank-sample.ts:414-428`
  - `src/application/editorial-profiles.ts:90-94`
- **Remediation:**
  - Use a unified, language-aware case folder across WP05 and WP06: when `language === 'tr'`, fold with `turkishSurfaceLowercase` (`src/application/turkish-tokenizer.ts:62-75`, which preserves `1:1` UTF-16 code-unit length so all slice offsets `[idx, idx + needle.length)` remain exact!); when `language === 'en'`, fold with `asciiLower`.

---

### Finding `F-06`: Single-Document Writing QA Section-Scope Trap (`declaredSection: 'all'` Skips Section-Scoped Rules & Lacks Markdown Heading Segmentation)

- **Affected User Job & Impact:** Running a single-document Writing QA audit on a complete multi-section IMRaD manuscript in `/writing-qa`.
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* When a user selects `All / Whole Manuscript` (`declaredSection: 'all'`) in `/writing-qa` and audits a full Markdown manuscript containing `# Introduction`, `# Methods`, `# Results`, and `# Discussion` headings, section-scoped editorial rules (e.g., `methods`-scoped rules like `"utilize"` -> `"use"`, or `results`-scoped rules like `"statistically significant"`) should either run within their corresponding Markdown sections or run across the whole manuscript with section-scope disclosure.
  - *Actual:* `ruleMatchesSection` in `src/application/writing-qa-editorial.ts:190-194` implements:
    ```ts
    function ruleMatchesSection(ruleScope: EditorialRuleScope, declaredSection: QaSectionScope): boolean {
      if (ruleScope === 'all') return true;
      if (declaredSection === 'all' || declaredSection === 'unknown') return false;
      return ruleScope === declaredSection;
    }
    ```
    Because `declaredSection === 'all'` returns `false` for every rule whose `ruleScope !== 'all'`, selecting **`All / Whole Manuscript` silently skips 11 of the 14 built-in WP05 editorial rules** (all rules scoped to `introduction`, `methods`, `results`, or `discussion`)! Meanwhile, WP05 already has an IMRaD Markdown heading parser (`classifyHeadingSection` in `src/application/phrasebank-discovery.ts:215-222`), which WP06 never calls.
- **Exact Source Locations:**
  - `src/application/writing-qa-editorial.ts:190-194`
  - `src/application/writing-qa-engine.ts:88-107`
  - Compare with `src/application/phrasebank-discovery.ts:215-261` (`classifyHeadingSection` / `segmentIntoSentenceBlocks`)
- **Remediation:**
  1. When `format === 'markdown'` and `declaredSection === 'all'`, segment the Markdown document by top-level IMRaD headings (`# Introduction / Giriş`, `# Methods / Yöntem`, `# Results / Bulgular`, `# Discussion / Tartışma`, `# Conclusion / Sonuç`) so each prose span carries its detected `ImradSection`, falling back to `'all'` when no heading is present.
  2. When `declaredSection === 'all'` on an unheaded document, evaluate section-specific rules as advisory findings with an explicit note (`"[Scoped to Methods; evaluated across whole-manuscript mode]"`), or let the user toggle `"Include section-specific rules in Whole Manuscript mode"`.

---

### Finding `F-07`: Writing QA and Turkish Analysis 1,000-Expression Cap Truncates by Random UUID Order, Splitting Concept Translation Pairs

- **Affected User Job & Impact:** Running `/writing-qa` or `/turkish` against a canonical library that grows beyond 1,000 expressions (`WRITING_QA_LIMITS.maxSelectedExpressions = 1_000`, `TURKISH_LIMITS.maxSelectedExpressions = 1_000`).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* If a library has >1,000 expressions, concept integrity must be preserved (either all expressions of a concept are included together, or matching scans all expressions in the Aho-Corasick automaton—which handles 10,000+ patterns in <15 ms—while capping *emitted findings*, not input lexicon concepts).
  - *Actual:* Both `selectScopedCanonicalExpressions` (`src/application/writing-qa-terminology.ts:68-90`) and `selectScopedTurkishExpressions` (`src/application/turkish-morphology.ts:445-480`) sort `snapshot.expressions` by `compareCodeUnits(a.id, b.id)` (where `id` is a random `crypto.randomUUID()` string!) and slice `.slice(0, 1000)`.
  - Because each expression gets an independent random UUID, a concept whose English preferred expression has UUID `"12a4..."` (included in top 1,000) and whose Turkish preferred expression has UUID `"e9f1..."` (dropped after index 1,000) has its bilingual concept split in half! In `/writing-qa`, this causes false `bilingual-missing-target-term` warnings (`"No target-language expression is registered for concept..."`) even though the Turkish expression *is* registered in the library!
- **Exact Source Locations:**
  - `src/application/writing-qa-terminology.ts:75-89`
  - `src/application/turkish-morphology.ts:456-477`
- **Remediation:**
  - Group expressions by `conceptId` before applying any concept-level bound so a concept's expressions are never split across a truncation boundary, and raise the Aho-Corasick lexicon limit to `10,000` expressions (or scan all registered expressions in the single-pass Aho-Corasick trie and apply `maxFindings` / `maxOccurrences` only to the output).

---

### Finding `F-08`: Shared International Scientific Symbols (`language.kind === 'shared'`) Misclassified as Missing Both EN and TR in Quality Inspector and Enrichment

- **Affected User Job & Impact:** Auditing library quality in `/exchange` (`QualityInspectorPanel`) and discovering enrichment gaps in `/enrichment` (WP04) for international scientific symbols (`p53`, `CD4+`, `TNF-α`, `IL-6`, `CRISPR-Cas9`, `HLA-B27`).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* The domain schema (`src/domain/schema.ts:18-24`) explicitly defines `language: { kind: 'shared' }` for cross-linguistic scientific symbols, gene/protein names, and chemical formulas that are shared across English and Turkish. A concept represented by a shared preferred symbol (or a concept that uses a shared symbol alongside a Turkish expansion) should not be flagged as defective for lacking an `'en'` or `'tr'` expression unless the user specifically opts into expanding shared symbols.
  - *Actual:*
    1. In `src/application/quality-inspector.ts:98-105`, `classifyLanguageBucket` maps `{ kind: 'shared' }` to `'shared'`, and line 137 counts `langKey === 'undetermined' || langKey === 'shared'` into `undeterminedCount`! Then lines 267-271 emit **both** `MISSING_EN_EXPRESSION` and `MISSING_TR_EXPRESSION` whenever `enExprs.length === 0` or `trExprs.length === 0`, even if `sharedExprs.length > 0`.
    2. In `src/application/enrichment-tasks.ts:34-41, 139-140`, `languageMatchesFilter` returns `false` when `lang.kind === 'shared'` and `filter === 'en'` or `'tr'`. Consequently, `discoverEnrichmentTasks` flags every concept that has only a `{ kind: 'shared' }` expression as having both `missing-en` and `missing-tr` tasks!
    3. Conversely, in `src/application/writing-qa-terminology.ts:48-55` and `src/application/turkish-morphology.ts:436-443`, `language.kind === 'shared'` **is** treated as matching both `'en'` and `'tr'`. Thus, WP03/WP04 and WP06/WP07 contradict each other on the semantics of `language.kind === 'shared'`.
- **Exact Source Locations:**
  - `src/application/quality-inspector.ts:98-105, 137, 267-271`
  - `src/application/enrichment-tasks.ts:34-41, 139-140`
- **Remediation:**
  - Separate `sharedCount` from `undeterminedCount` in `QualitySummary`. Do not emit `MISSING_EN_EXPRESSION` / `MISSING_TR_EXPRESSION` (or `missing-en` / `missing-tr` in WP04) by default when a concept has a `{ kind: 'shared', role: 'preferred' }` symbol; instead, offer an explicit optional filter/check `"Suggest full-name EN/TR expansions for shared symbols"`.

---

### Finding `F-09`: Turkish Case-Folding Bug (`.toLowerCase()`) and Character-Substring Nesting Bug in WP05 Phrasebank Discovery

- **Affected User Job & Impact:** Searching Turkish phrases with `Advisory case-folded lookup` enabled and running the Bounded N-Gram Demo in `/phrasebank` (WP05).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:*
    1. Searching for `"İstatistiksel"` or `"istatistiksel"` (or `"Işık"` vs `"ışık"`) with advisory case-folded lookup in `/phrasebank` should respect Turkish dotted/dotless `İ→i` and `I→ı` rules.
    2. In `extractBoundedLocalNgramCandidates`, an n-gram candidate `"in vitro"` should only be marked `nestedInsideLonger: true` if its **token sequence** is a contiguous token subsequence of a longer extracted n-gram, not if its characters happen to appear as a substring inside an unrelated word.
  - *Actual:*
    1. `src/application/phrasebank-discovery.ts:65, 88` uses JavaScript's default `.toLowerCase()` (`const normalizedQuery = rawQuery.toLowerCase()` and `const hay = advisoryFold ? text.toLowerCase() : text`). In JavaScript, `'İ'.toLowerCase()` produces `'i\u0307'` (2 code units: Latin small `i` + combining dot above `U+0307`), which **fails to match** precomposed `'i'` (`U+0069`) in `"istatistiksel"`, and `'I'.toLowerCase()` produces `'i'` instead of Turkish dotless `'ı'`!
    2. `src/application/phrasebank-discovery.ts:373-375` checks `other.length > entry.surface.length && other.includes(entry.surface)` (raw character substring) instead of token-boundary subsequence (`isStrictTokenSubsequence` as used in `src/application/ranking.ts:44-58`).
- **Exact Source Locations:**
  - `src/application/phrasebank-discovery.ts:65, 88, 373-375`
- **Remediation:**
  - Replace `.toLowerCase()` in `phrasebank-discovery.ts` with `turkishSurfaceLowercase` (when the variant or filter language is `'tr'` or `'all'`) + `.normalize('NFC')`, and replace `other.includes(entry.surface)` in `extractBoundedLocalNgramCandidates` with token-array subsequence matching (`isStrictTokenSubsequence`).

---

### Finding `F-10`: Host-Locale Non-Determinism (`.localeCompare()`) and Formula Trigger Prefix Mismatch in Library Quality Inspector

- **Affected User Job & Impact:** Deterministic cross-machine ordering and spreadsheet formula-risk detection in `/exchange` (`QualityInspectorPanel`).
- **Severity:** **Low**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* Per `S1-IMPLEMENTATION-CONTRACTS-v0.1.md`, all sorting across TermForge must use deterministic UTF-16 code-unit ordering (`compareCodeUnits`), never host-locale-dependent `.localeCompare()`. And formula-risk detection in `inspectLibraryQuality` must match the exact trigger pattern enforced by `exportLibraryCsv` (`src/application/exchange.ts:209`) and `detectFormulaTrigger` (`src/domain/staging-mapping.ts:138`).
  - *Actual:*
    1. `src/application/quality-inspector.ts:240, 242, 257, 304, 306, 324` uses `.localeCompare()` without any locale argument (`a.text.localeCompare(b.text)`), which sorts Turkish letters (`ç, ğ, ı, İ, ö, ş, ü`) and case differently depending on the OS/browser default locale.
    2. `src/application/quality-inspector.ts:9-13` defines `FORMULA_LEADING_CHARS = new Set(['=', '+', '-', '@', '\t', '\r'])` and checks only `text[0]`, omitting both `'\n'` and expressions with leading spaces before a formula character (e.g., `" =SUM(A1)"`), which `exchange.ts:209` and `staging-mapping.ts:138` catch via `/^[ \t\r\n]*[=+\-@\t\r\n]/`.
- **Exact Source Locations:**
  - `src/application/quality-inspector.ts:9-13, 240-243, 257, 304-306, 324`
- **Remediation:**
  - Replace all `.localeCompare()` calls in `quality-inspector.ts` with `compareCodeUnits` (`@/domain/schema`) and replace `hasFormulaLeadingChar` with `detectFormulaTrigger` (`@/domain/staging-mapping`).

---

### Finding `F-11`: Canonical Schema v1 Rigidity — No Concept Metadata (Label/Definition/Domain), No Delete/Merge/Move/Unconfirm Operations, and Irreversible Typo Lock-In

- **Affected User Job & Impact:** Long-term curation and maintenance of a canonical terminology library in `/library`.
- **Severity:** **High**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* In any concept-oriented terminology management system (ISO 16642 TBX / ISO 704 / ISO 1087), a `Concept` record carries concept-level metadata (at minimum an optional human-readable label/title, subject domain/subdomain, definition, and editorial note), and a curator can correct mistakes via reviewed transactional operations: deleting an accidentally created concept or expression, merging two duplicate concepts, moving an expression that was linked to the wrong concept, or revoking/superseding an assertion made in error.
  - *Actual:*
    1. `ConceptSchema` (`src/domain/schema.ts:76-83`) contains **only** `{ id, revision, createdAt, updatedAt }`. Because a concept has no label, domain, or definition, every workspace in TermForge (`/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`) displays raw random UUID fragments like `Concept 3f9a1c02`!
    2. `ChangeOpSchema` (`src/domain/changes.ts:199-214`) supports only 6 operations: `createConcept`, `addExpression`, `updateExpression`, `assertValue`, `retainDocument`, and `deleteRetainedDocument`. There is **no** `deleteConcept`, `deleteExpression`, `mergeConcepts`, `moveExpression`, `updateConceptMetadata`, or `revokeAssertion`.
    3. Worse still, when a user clicks `Confirm text & language` (`proposeConfirmExpression` in `src/application/library.ts:135-171`), `assertValue` permanently locks the expression's `text` and `language` (`src/domain/changes.ts:446-463`). If a user accidentally confirms an expression with a typo (or if an expression was created on the wrong concept), it can **never be edited, moved, unconfirmed, or deleted** without wiping the entire IndexedDB database!
- **Exact Source Locations:**
  - `src/domain/schema.ts:76-83` (`ConceptSchema`)
  - `src/domain/changes.ts:199-214, 439-481` (`ChangeOpSchema`, `evaluateChangeOnSnapshot`)
- **Remediation:**
  - Extend the canonical schema (backward-compatibly with optional fields on `Concept`: `label?: string`, `domain?: string`, `definition?: string`, `notes?: string`) and add reviewed, auditable lifecycle operations to `ChangeOp`: `updateConcept`, `deleteExpression` (soft-archive or hard-delete with audit trail), `deleteConcept`, `mergeConcepts`, `moveExpression`, and `revokeAssertion` (requiring explicit human confirmation and rationale in `ChangeApprovalDialog`).

---

### Finding `F-12`: Empty-Only Backup Restore Trap — `restoreEmpty` Requires `Rev 0` Database, But UI Provides No Database Reset/Clear Action

- **Affected User Job & Impact:** Restoring a pre-commit or complete canonical backup (`termforge-backup` v1) in `/exchange` after an unwanted import, enrichment commit, or curation mistake.
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* Both WP03 (`DataOperationsPanel`) and WP04 (`EnrichmentWorkspace`) mandate downloading a pre-commit canonical backup before committing additive changes so the user can recover if they want to roll back. Therefore, `/exchange` must allow the user to actually restore that backup without opening browser DevTools to manually delete IndexedDB!
  - *Actual:* `DexieLibraryRepository.restoreEmpty` (`src/adapters/storage/dexie-library.ts:413-436`) strictly rejects restoring into any non-empty database (`if (currentRev !== 0 || counts.some((c) => c > 0)) return { kind: 'reject', reason: 'not-empty', ... }`). Yet `BackupPanel.tsx` (`src/features/exchange/BackupPanel.tsx:1-215`) provides **no UI button or workflow to reset/clear the current non-empty IndexedDB database** (after downloading a safety backup)! A user at `Rev 4` who wants to roll back to their `Rev 3` pre-commit backup is permanently blocked by `"Restore is only permitted into an empty library"` unless they know how to open Chrome DevTools -> Application -> IndexedDB -> Delete database.
- **Exact Source Locations:**
  - `src/adapters/storage/dexie-library.ts:413-436`
  - `src/features/exchange/BackupPanel.tsx:86-99, 134-212`
- **Remediation:**
  - Add a guarded **"Reset Local Library to Empty (Rev 0)"** (or **"Replace Non-Empty Library with Verified Backup"**) workflow in `BackupPanel.tsx` that enforces the same safety pattern as WP03/WP04: (1) require downloading a fresh backup of the current non-empty library first, (2) require checking an explicit confirmation checkbox (`"I have downloaded a backup of my current library (Rev N) and confirm resetting local IndexedDB"`), and (3) atomically clear or replace all 9 tables inside a single Dexie `rw` transaction.

---

### Finding `F-13`: Provenance Erasure on Staged Import (WP03) and Enrichment Commit (WP04)

- **Affected User Job & Impact:** Auditing where expressions in the canonical library came from (manual entry vs. extraction review vs. CSV/TSV batch import vs. dictionary/enrichment review).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:* Expressions committed via WP03 staged CSV/TSV import (`import-planner.ts`) or WP04 reviewed source enrichment (`enrichment-planner.ts`) should carry distinct provenance metadata indicating they were imported from a delimited file or enriched from a reviewed source packet (`sourceId`, `packetId`, `taskId`).
  - *Actual:* Because `ProvenanceKindSchema` (`src/domain/schema.ts:116`) only allows `'manual' | 'reviewed-candidate'`, both `buildImportCommitProposal` (`src/application/import-planner.ts:189-195, 225-231`) and `buildEnrichmentCommitProposal` (`src/application/enrichment-planner.ts:237-243`) hardcode `provenance: { id, expressionId, kind: 'manual', createdAt, source: null }`! Once committed, imported and enriched terms are indistinguishable from manually typed terms, and all WP04 source attribution (`sourceId: 'synthetic-biomedical-pack-v1'`, `entryId`, `evidenceNote`) is permanently discarded.
- **Exact Source Locations:**
  - `src/domain/schema.ts:116-124` (`ProvenanceKindSchema`, `ProvenanceSchema`)
  - `src/application/import-planner.ts:189-195, 225-231`
  - `src/application/enrichment-planner.ts:237-243`
- **Remediation:**
  - Expand `ProvenanceKindSchema` to `'manual' | 'reviewed-candidate' | 'staged-import' | 'reviewed-enrichment'` and add optional structured attribution metadata (`importFilename?: string`, `sourceId?: string`, `sourceEntryId?: string`) to `ProvenanceSchema`.

---

### Finding `F-14`: WP05 Phrasebank & Editorial Session Silo, Missing Delete/Edit Operations, and 200k-Char Portable File Cap Dead-End

- **Affected User Job & Impact:** Authoring, curating, and reusing academic phrasebank entries and editorial profiles across sessions and between `/phrasebank` (WP05) and `/writing-qa` (WP06).
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:*
    1. Users authoring phrases, variants, rules, and profiles in `/phrasebank` should be able to edit or remove/archive variants, rules, and profiles, and should not lose their work on an accidental browser tab refresh or navigation.
    2. Navigating from `/phrasebank` to `/writing-qa` in the same session should allow `/writing-qa` to immediately inspect the active in-session WP05 workspace without forcing a JSON download and re-upload round-trip.
    3. The in-session capacity limits and portable save capacity limits should be aligned so a user can never create a valid in-session workspace that is impossible to save.
  - *Actual:*
    1. `PhrasebankSessionController` (`src/features/phrasebank/phrasebank-controller.ts:147-178`) stores its state only inside a component-local `useRef` in `PhrasebankWorkspace.tsx:73-79`. Unlike `/extraction` (which uses module-scoped `session-run-store.ts`), **merely clicking a navigation link from `/phrasebank` to `/writing-qa` or `/library` inside the SPA unmounts `PhrasebankWorkspace` and permanently wipes the entire unsaved WP05 phrasebank session**!
    2. `PhraseEditorialChangeOpSchema` (`src/application/phrasebank-session.ts:69-77`) has `archivePhrase`, `updateRule`, and `updateProfile`, but `PhrasebankWorkspace.tsx` provides **no UI to edit existing phrase metadata, edit or remove a variant, edit a rule's target/replacement, or edit/archive a profile**.
    3. While `PHRASEBANK_LIMITS` allows `5,000` phrases and `15,000` variants in memory, `PHRASEBANK_LIMITS.maxPortableUtf16Chars` is capped at `200,000` UTF-16 chars (~150–250 phrases with metadata). Once a user crosses 200,000 chars, `Save portable workspace JSON` disables fail-closed (`FIR-04`), and because archiving a phrase (`archived: true`) keeps the phrase in `workspace.phrases` rather than deleting it, **there is no way in the UI to shrink the workspace below 200,000 chars without clicking `Clear session` and losing everything**!
- **Exact Source Locations:**
  - `src/features/phrasebank/PhrasebankWorkspace.tsx:73-79, 146-167`
  - `src/domain/phrasebank.ts:20-34` (`PHRASEBANK_LIMITS`)
  - `src/domain/phrasebank-portable.ts:60-112` (`measurePhraseEditorialPortableBudget`)
- **Remediation:**
  1. Hoist the WP05 session state (and similarly WP06/WP07 session state) into a module-scoped session store (or optional separate local IndexedDB database `termforge-phrasebank-v1` isolated from canonical `termforge-library-v1`) so SPA route transitions between `/phrasebank` and `/writing-qa` preserve the workspace and `/writing-qa` can bind directly to the active WP05 session in 1 click.
  2. Add `deletePhrase`, `deleteVariant`, `deleteRule`, and `deleteProfile` operations to `PhraseEditorialChangeOp` so users can prune entries and reduce byte size.
  3. Align `maxPortableUtf16Chars` with `maxPortableBytes` (`2,097,152` bytes / `1,500,000` UTF-16 chars) instead of artificially choking at `200,000` chars (9.5% of the 2 MiB byte budget).

---

### Finding `F-15`: Navigation Fragmentation (WP04–WP07 Hidden from `AppHeader` and Home Page) & Concept-View Search Hiding Sibling Translations in `/library`

- **Affected User Job & Impact:** Discovering and switching between TermForge's 7 functional workspaces, and looking up bilingual equivalents in `/library`.
- **Severity:** **Medium**
- **Evidence Status:** `CONFIRMED-SOURCE`
- **Expected vs. Actual Behavior:**
  - *Expected:*
    1. All major workspaces should be discoverable from the global navigation header (`AppHeader.tsx`) and the `/` Overview landing page.
    2. In `/library`, when a user switches to `Concepts` view (`viewMode === 'concepts'`) and searches for `"TNF-α"` (or `"cytokine storm"`), the matching concept card should display **all** expressions belonging to that concept (both English and Turkish) so the user can see the concept's translation equivalent!
  - *Actual:*
    1. Because `src/components/AppHeader.tsx:11-16` and `src/app/page.tsx:19-70` were frozen during WP01 to preserve early E2E tests (`tests/e2e/shell.spec.ts`), the global header and home page only list `Overview`, `Library`, `Extraction`, and `Export & Recovery`. The four workspaces built in WP04–WP07 (`/enrichment`, `/phrasebank`, `/writing-qa`, `/turkish`) are completely invisible from the top navbar and home page, hidden behind secondary buttons inside `/exchange`!
    2. In `src/features/library/ExpressionList.tsx:159-171`, `conceptsWithExpressions` groups **only `filteredExpressions`** (the expressions that matched the search substring and language filter) rather than matching concepts where *any* expression matches and then displaying all sibling expressions of those matched concepts (`snapshot.expressions.filter(e => e.conceptId === c.id)`). Thus, searching for `"TNF-α"` in `Concepts` view hides `"tümör nekroz faktörü alfa"` inside the concept card!
- **Exact Source Locations:**
  - `src/components/AppHeader.tsx:11-16`
  - `src/app/page.tsx:19-70`
  - `src/features/library/ExpressionList.tsx:136-171`
- **Remediation:**
  - Add a structured workspace navigation bar / grouped menu in `AppHeader.tsx` and update `/` Overview to surface all 7 workspaces by lifecycle stage.
  - In `ExpressionList.tsx` (`viewMode === 'concepts'`), filter *concepts* that have at least one expression matching `searchQuery` and `languageFilter`, and render all sibling expressions of each matched concept (highlighting the matched expression).

---

## 3. Architecture, Performance, Privacy, Resilience, and Test Oracle Evaluation

### 3.1 Architecture & Code Quality Critique (`CONFIRMED-SOURCE`)
- **What Is Exemplary:**
  - Strict separation between `src/domain`, `src/application`, `src/adapters`, and `src/features`. Zero circular dependencies.
  - Race-hardened controllers (`LibraryOperationController`, `ExtractionConcurrencyController`, `DataOperationsController`, `EnrichmentSessionController`, `PhrasebankSessionController`, `WritingQaSessionController`, `TurkishSessionController`) using monotonic epoch/generation counters, synchronous pre-dispatch live gates (`FIR-01`), and `AbortController` cancellation.
  - Zero `any` types, strict Zod v4 schema parsing at every boundary, and pre-read byte-size guards (`file.size > limit` checked before `file.arrayBuffer()` / `file.text()`) preventing browser OOM crashes on oversized file uploads.
- **Architectural Debt Identified:**
  - **Cross-Workspace Duplication:** Markdown prose parsing is implemented twice (`src/adapters/documents/markdown.ts` for WP02/WP06 and `parseTurkishMarkdownProseSpans` in `src/application/turkish-tokenizer.ts` for WP07 — notably, the WP07 copy lacks WP02's reference-definition `[ref]: https://...` line exclusion!). Similarly, IMRaD heading detection exists in `src/application/phrasebank-discovery.ts` (WP05) but is missing from `src/application/writing-qa-engine.ts` (WP06).
  - **Component Monoliths:** `PhrasebankWorkspace.tsx` (1,937 lines), `WritingQaWorkspace.tsx` (1,347 lines), `EnrichmentWorkspace.tsx` (913 lines), and `TurkishWorkspace.tsx` (991 lines) embed all sub-tabs, forms, and tables in a single file per workspace.

### 3.2 Performance & Scalability Critique (`CONFIRMED-SOURCE` / `HISTORICAL-REPORT`)
- **Measured Strengths (`HISTORICAL-REPORT`):** Production browser qualification (`tests/qualification/production-performance.spec.ts`) verified 5,000 repeated spans in `~1.12 s` and 10,000 repeated spans in `~3.06 s` (C-Value re-ranking in `~112 ms`) with 100-row table pagination and 250-segment source highlight pagination (`FIR-02`).
- **Algorithmic Bottlenecks Identified (`CONFIRMED-SOURCE`):**
  1. **Whole-Snapshot Full-Table Read & Clear-and-Rewrite on Every Canonical Commit (`src/adapters/storage/dexie-library.ts:227-370`):**
     - `applyChange` loads the **entire** IndexedDB database into memory (`loadSnapshotInTransaction`), evaluates the change in memory, and then calls `concepts.clear(); concepts.bulkAdd(...)` and `expressions.clear(); expressions.bulkAdd(...)` on every single commit! While fast at 50–500 concepts, clearing and rewriting 10,000+ concepts and expressions on every single concept creation scales as $O(N_{\text{total}})$ IndexedDB writes per commit instead of $O(N_{\text{changed}})$ targeted row upserts.
  2. **Turkish Morphology $O(T \times W \times R)$ Sliding Window (`src/application/turkish-morphology.ts:624-738`):**
     - `analyzeTurkishMorphologyAndExact` iterates over every token position, tests up to `MAX_MULTIWORD_TOKENS = 5` window lengths, and tests all 30 `TR_MORPH_RULES` per window. This remains fast (`< 50 ms`) on 50,000 chars because dictionary lookups hit a `Map<string, MorphBaseEntry[]>`, but adding consonant-softening and compound-plural rules should pre-index inflected candidate stems or filter by final character class before rule iteration.
  3. **Substring Scan in WP06 Editorial Check (`src/application/writing-qa-editorial.ts:304-345`):**
     - Scans each prose span with `haystack.indexOf(needle)` for each active literal rule ($O(R \times \text{textLength})$) rather than compiling active literal rules into an Aho-Corasick automaton like `AhoCorasickRegisteredMatcher`.

### 3.3 Data Integrity, Privacy, Security, and Resilience Critique (`CONFIRMED-SOURCE`)
- **Verified Strengths:**
  - **Zero Network Exfiltration:** Confirmed zero `fetch`, `XMLHttpRequest`, `WebSocket`, `navigator.sendBeacon`, or external asset URLs across all 93 source files.
  - **Cryptographic Envelope Integrity:** Canonical backups (`termforge-backup`), dictionary packs (`termforge-dictionary-pack`), review packets/responses (`termforge-review-packet` / `termforge-review-response`), and portable phrasebanks (`termforge-phrase-editorial-workspace`) all verify deterministic SHA-256 digests via Web Crypto (`crypto.subtle.digest`) and reject cross-format confusion.
  - **Untrusted Input Quarantine (`src/domain/review-guard.ts`) & Spreadsheet Formula Neutralization:** Untrusted review responses are scanned for prompt-injection directives, HTML/script tags, Markdown links, control characters, and formula triggers; CSV exports neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` (including after leading whitespace).
  - **Default Source-Text Omission in Advisory Reports (`FIR-03`):** WP06 and WP07 exports omit raw manuscript text and surrounding context by default, requiring two explicit checkboxes to include bounded `±48` char excerpts.

### 3.4 Critical Evaluation of the Test Suite as an Oracle (`CONFIRMED-SOURCE`)
Why did a 265/265 passing test suite (`220` unit + `39` E2E + `2` perf + `4` dependency gate) miss `F-01` through `F-15`?
1. **Domain-Level Shortcut in Multi-Step Workflow Tests:** `tests/unit/retention.test.ts` bundled `retainDocument` + `createConcept` into one `ChangePayload`, whereas the UI (`ExtractionWorkspace.tsx`) dispatches them as separate commits—leaving the UI's stale-lock interaction between `retainDocument` and `createConcept` (`F-01`) completely untested.
2. **Fixture Alignment Bias ("Testing the Happy Path of the Rules"):**
   - In WP07 (`turkish-morphology.test.ts`, `synthetic-turkish-fixtures.ts`), `user-confirmed` assertions were only attached to `p53` (`shared`), never to a Turkish (`tr`) term (`F-02`), and multi-word Turkish morphology test cases only used bare-noun heads (`"periodontal bağ"`, `"kök hücre"`), never possessive compound heads (`"sitokin fırtınası"` -> `"sitokin fırtınasında"`, `F-03`).
   - In WP06 (`synthetic-writing-qa-fixtures.ts`), the bilingual target fixture placed Turkish terms in nominative citation form (`F-04`), and the single-document fixture set `declaredSection: 'methods'` rather than `declaredSection: 'all'` (`F-06`).
3. **Recommendation for Future Test Oracles:** Introduce **adversarial linguistic & workflow property tests** (e.g., testing every multi-word Turkish term in the fixture under all 6 Turkish grammatical cases and plural+case combinations; testing multi-candidate sequential UI acceptance after local source retention; testing confirmed Turkish terms in morphology analysis; and testing whole-manuscript multi-section Markdown QA audits).
