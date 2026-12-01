# 04 — Scientific, Linguistic, and Intelligence Research (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Scope:** In-depth scientific and linguistic evaluation of TermForge's terminology & lexicography model, English NLP & candidate ranking algorithms, Turkish & mixed EN/TR morphological and orthographic processing, academic writing & phrasebank workflows, and a concrete, measurable G5 scientific evaluation protocol.

---

## 1. Terminology & Lexicography Research (`CONFIRMED-SOURCE`)

### 1.1 Evaluation Against ISO 704 / ISO 1087 / ISO 16642 (TBX) Principles
TermForge's core domain model (`src/domain/schema.ts`) adopts the right foundational premise of modern computational terminology: **onomasiological (concept-oriented) modeling**, where language-specific lexical realizations (`Expression`) attach to a language-independent concept node (`Concept`) rather than flat bilingual word pairs.

However, first-principles comparison against ISO 16642 (TermBase eXchange — TBX-Core / TBX-Basic) and practical biomedical terminology curation reveals **five structural gaps** in `schema.ts`:

| Lexicographic Dimension | Current Implementation (`src/domain/schema.ts`) | Observed Scientific / Curation Limitation (`CONFIRMED-SOURCE`) | Recommended First-Principles Enhancement (`EXPLORATORY-PROPOSAL`) |
|---|---|---|---|
| **Concept Designation & Intension** | `Concept = { id, revision, createdAt, updatedAt }` (zero descriptive fields). | Concepts have no definition, subject field (`Immunology`, `Oncology`, `Periodontology`), or display label (`F-11`). Homographs (e.g., Turkish `"yüz"` meaning *facial surface* vs. *hundred*, or English `"expression"` meaning *gene expression* vs. *facial expression*) cannot be disambiguated by definition! | Add optional `label`, `subjectField`, `definition`, `broaderConceptId` (lightweight hierarchy), and `notes` to `Concept`. |
| **Term Status / Normative Role** | `ExpressionRole = 'preferred' | 'alternative' | 'unspecified'`. | There is no `'deprecated' | 'admitted' | 'avoid'` role on canonical `Expression` records! If a Turkish medical society deprecates an older calque or anglicism (e.g., `"limitasyon"`, `"apoptozis"` in favor of `"kısıtlılık"`, `"apoptoz"`), the curator cannot register the deprecated form on the concept in `/library` so `/writing-qa` automatically flags it and suggests the concept's `'preferred'` form. Currently, the user must duplicate that knowledge as an unconnected literal rule in `/phrasebank`! | Add `'deprecated'` (or `'avoid'`) to `ExpressionRoleSchema`. When `/writing-qa` sees a `'deprecated'` expression of concept $C$ in text, it automatically flags it as a **warning** (higher severity than an `'alternative'` form) and suggests $C$'s `'preferred'` form! |
| **Term Type / Lexical Category** | Not modeled (`Expression` only has `text`, `language`, `role`). | Abbreviations, acronyms (`TNF-α`, `PCR`, `OS`), full forms (`tumor necrosis factor alpha`), chemical formulas, and morphological stems are treated identically. An author writing an abstract needs to know whether an abbreviation was introduced with its full form on first mention. | Add optional `termType?: 'full-form' | 'abbreviation' | 'symbol' | 'formula' | 'phrase'` to `Expression`. |
| **Shared International Symbols (`language.kind === 'shared'`)** | Modeled as `{ kind: 'shared' }`, disjoint from `{ kind: 'language', tag: 'en' | 'tr' }`. | As proven in `F-08`, WP03 Quality Inspector and WP04 Enrichment treat concepts with only a `'shared'` symbol (`p53`, `CD4+`) as defective ("Missing EN" and "Missing TR"). In real biomedical prose, gene/protein symbols (`p53`, `BRCA1`, `CD4+`, `IL-6`) *are* the preferred designation in both English and Turkish, often accompanied by an optional full descriptive expansion. | Define clear lexicographic semantics: a `'shared'` preferred expression satisfies concept presence in both EN and TR by default, while allowing optional language-specific full-form expansions (`"tümör baskılayıcı p53"`, `"tumor protein p53"`). |
| **Provenance & Attribution** | `Provenance = { id, expressionId, kind: 'manual' | 'reviewed-candidate', source: SourceSpanRef | null }`. | Reachable UI commits always store `source: null` (`F-01`), and WP03/WP04 imports erase external source attribution (`F-13`). | Fix `F-01` so retained-document spans persist, and record structured provenance for CSV imports and dictionary/review-packet enrichments. |

---

## 2. English NLP, Candidate Extraction, and Ranking Analysis (`CONFIRMED-SOURCE`)

### 2.1 How the Current English Pipeline Works
1. **Registered Matching (`src/adapters/matching/registered-matcher.ts`):**
   - Builds an Aho-Corasick trie over all canonical `Expression.text` strings (`case-sensitive`, exact UTF-16 code units).
   - Classifies left/right character boundaries into `valid`, `glued` (letter/digit touch), `hyphen-attached`, `slash-attached`, or `apostrophe-attached`. Only `valid` boundaries become `known-form` or `ambiguous-form` occurrences (`src/application/extraction.ts:154-205`).
2. **Candidate Discovery (`src/adapters/nlp/wink-engine.ts` + `src/application/scientific-candidates.ts`):**
   - `wink-nlp` (`wink-eng-lite-web-model`) segments sentences and assigns Penn-style POS tags.
   - Extracts contiguous `ADJ* NOUN+` spans (`ruleId: 'pos-adj-noun-span'`, regarding `NOUN`/`PROPN` as noun heads and `ADJ` as modifiers, up to 5 tokens) plus single-token scientific symbol/digit/Greek tokens (`hasScientificSymbolShape`).
   - `extractScientificAndSymbolCandidates` runs a regex scanner (`/[\p{L}\p{N}\u0370-\u03FF\u1F00-\u1FFF][\p{L}\p{N}\u0370-\u03FF\u1F00-\u1FFF+\-/\u2010-\u2014.]*/gu`) to capture hyphenated/slashed/Greek/superscript tokens (`TNF-α`, `CD4+`, `IL-1β`, `CRISPR-Cas9`, `α-synuclein`) and adjacent noun phrases (`ruleId: 'sci-symbol-token'` / `'sci-symbol-phrase'`).
3. **Candidate Ranking (`src/application/ranking.ts`):**
   - Implements three deterministic modes:
     - `frequency`: Raw document frequency $f(a)$.
     - `c-value`: Frantzi, Ananiadou & Mima (2000) C-Value formula:
       $$\text{C-Value}(a) = \log_2(|a| + 1) \cdot \left( f(a) - \frac{1}{|T(a)|} \sum_{b \in T(a)} f(b) \right)$$
       where $|a|$ is token count and $T(a)$ is the set of longer candidate types containing $a$ as a strict contiguous token subsequence.
     - `specificity`: $\text{C-Value}(a) \cdot (1 + 0.15 \cdot \min(\text{charLen}, 40) / 10) + (\text{hasSymbol} ? 1.5 : 0)$.

### 2.2 First-Principles Critique & Algorithmic Limitations (`CONFIRMED-SOURCE`)

1. **Exact-Only Registered Matching Misses English Plural/Case Variants (`"stem cell"` vs `"stem cells"`, `"Macrophage"` vs `"macrophage"`):**
   - Because `AhoCorasickRegisteredMatcher` matches only exact case-sensitive UTF-16 literals, if a user registers `"periodontal ligament stem cell"` (singular, lowercase) in `/library`, an occurrence of `"Periodontal ligament stem cells"` (sentence-initial capital + plural `-s`) in `/extraction` or `/writing-qa` is **not** recognized as a `known-form` of that concept! Instead, `/extraction` treats `"Periodontal ligament stem cells"` as a completely unrelated `new-candidate`.
   - *Opportunity:* Just as WP07 introduces an explicit, separated `morphology-hypothesis` layer for Turkish without corrupting exact matches, English extraction and QA should support a conservative, explicitly labeled **English Inflection & Sentence-Initial Case Hypothesis** layer (regular plurals `-s`, `-es`, `-ies -> -y`, Greek/Latin biomedical plurals `-a/-um`, `-ae/-a`, `-es/-is`, and sentence-initial capitalization when not a mixed-case symbol like `p53`).
2. **Coordinate & Prepositional Biomedical Term Truncation (`ADJ* NOUN+` Boundary):**
   - `wink-engine.ts:81-118` breaks candidate spans at prepositions (`of`, `in`, `for`), participles (`VBN`/`VBG` when tagged as `VERB` by `wink-eng-lite-web-model`, such as `" T-cell mediated immunity "` or `" polymerase chain reaction-based assay "`), and coordination (`" head and neck squamous cell carcinoma "`).
   - Extending the grammar with bounded `NOUN+ PREP ADJ* NOUN+` (for `of`) and hyphenated participle modifiers (`VBN`/`VBG` inside a noun phrase) would substantially improve recall on multi-word biomedical terms.
3. **Overlap Drop Between Registered Sub-Terms and Longer Unknown Terms (`src/application/extraction.ts:154-230`):**
   - `analyzeDocumentText` places all valid registered matches into `occupied` first, and then **discards any extracted candidate that overlaps any occupied span** (`if (overlapsAny(span.start, span.end, occupied)) continue;`).
   - *Consequence:* If `"stem cell"` (or `"TNF-α"`) is already in `/library`, and a new manuscript contains `"periodontal ligament stem cell"` (or `"TNF-α receptor antagonist"`), the registered match on `"stem cell"` occupies `[21, 30)`, causing the extractor to **silently drop the longer unknown multi-word candidate `"periodontal ligament stem cell"`**!
   - *Remediation:* Do not discard a longer extracted candidate (`c.start <= reg.start && c.end >= reg.end && (c.end - c.start) > (reg.end - reg.start)`) just because it properly contains a shorter registered term; instead, surface the longer candidate as a `new-candidate` (or `nested-expansion-candidate` with a badge `"Contains registered term: stem cell"`).

---

## 3. Turkish & Mixed EN/TR Linguistic Analysis (`CONFIRMED-SOURCE`)

### 3.1 What WP07 Gets Right (`CONFIRMED-SOURCE`)
- **Orthographic Integrity (`turkishSurfaceLowercase` in `src/application/turkish-tokenizer.ts:62-75`):**
  - Strictly maps `İ (U+0130) -> i (U+0069)` and `I (U+0049) -> ı (U+0131)` with a 1-to-1 UTF-16 code-unit correspondence, avoiding JavaScript `.toLowerCase()`'s combining-dot bug (`i\u0307`) and ensuring that every `[start, end)` offset on a lowercased string is identical to the raw UTF-16 document slice.
- **Apostrophe & Symbol Protection (`turkish-morphology.ts:535-568`):**
  - Turkish scientific prose routinely attaches Turkish case suffixes via an apostrophe to international symbols, abbreviations, and numbers (`p53'ün`, `TNF-α'nın`, `CD4+'da`, `IL-6'ya`, `COVID-19'dan`).
  - Rather than guessing a mangled stem, `analyzeTurkishMorphologyAndExact` matches the exact prefix before the apostrophe (`p53`, `TNF-α`) via `AhoCorasickRegisteredMatcher` (recording `boundary: 'apostrophe-attached'`) and emits a transparent `symbol-or-numeric-apostrophe` notice.
- **Strict Separation of Exact Matches vs. Conservative Suffix Hypotheses:**
  - Never silently overwrites or merges guessed stems into IndexedDB.

### 3.2 Critical Linguistic Deficiencies in `tr-morph-v1` (`CONFIRMED-SOURCE`)

In addition to **`F-02`** (where `if (isExpressionProtected(expr, assertions)) continue;` accidentally excludes all user-confirmed Turkish terms from morphology matching), a systematic linguistic audit of `TR_MORPH_RULES` (`src/application/turkish-morphology.ts:37-360`) against real Turkish academic and biomedical morphology reveals four structural gaps:

#### Gap 1: Missing Pronominal-`n` (*Zamir n'si*) Oblique Case Rules for Turkish Possessive Compounds (`F-03`)
In Turkish medical and scientific terminology, over **70% of multi-word terms** are indefinite noun-noun compounds (*belirtisiz isim tamlaması*), where the head noun ends in the 3rd-person singular possessive suffix `-(s)ı / -(s)i / -(s)u / -(s)ü`:
- Examples: *bağışıklık sistemi*, *sitokin fırtınası*, *akış sitometrisi*, *hücre kültürü*, *gen ifadesi*, *kök hücre tedavisi*, *tümör mikroçevresi*, *oksidatif stres yanıtı*, *büyüme faktörü*.
- In Turkish morphotactics, whenever a word ending in the 3rd-person possessive suffix takes a case suffix, a **pronominal `'n'`** (*zamir n'si*) appears before the case suffix:

| Grammatical Case | Bare Vowel Stem (e.g., *hücre*, *doku*) | Possessive Compound Stem (e.g., *sitokin fırtınası*, *hücre kültürü*) | Currently in `TR_MORPH_RULES`? (`CONFIRMED-SOURCE`) |
|---|---|---|---|
| **Locative** | `-de / -da` (*hücrede*, *dokuda*) | **`-nde / -nda`** (*sitokin fırtınasında*, *hücre kültüründe*) | **NO — 100% False Negative (`F-03`)** |
| **Ablative** | `-den / -dan` (*hücreden*, *dokudan*) | **`-nden / -ndan`** (*sitokin fırtınasından*, *hücre kültüründen*) | **NO — 100% False Negative (`F-03`)** |
| **Dative** | `-ye / -ya` (*hücreye*, *dokuya*) | **`-ne / -na`** (*sitokin fırtınasına*, *hücre kültürüne*) | **NO — 100% False Negative (`F-03`)** |
| **Accusative** | `-yi / -yı / -yu / -yü` (*hücreyi*, *dokuyu*) | **`-ni / -nı / -nu / -nü`** (*sitokin fırtınasını*, *hücre kültürünü*) | **NO — 100% False Negative (`F-03`)** |
| **Genitive** | `-nin / -nın / -nun / -nün` (*hücrenin*, *dokunun*) | **`-nin / -nın / -nun / -nün`** (*sitokin fırtınasının*, *hücre kültürünün*) | Yes (coincidentally shares `-nin/-nın/-nun/-nün` with vowel-stem genitive) |

Because `MorphBaseIndex` is a **closed finite dictionary of registered canonical terms**, adding the 10 pronominal-`n` rules (`-nda`, `-nde`, `-ndan`, `-nden`, `-na`, `-ne`, `-nı`, `-ni`, `-nu`, `-nü`, gated on `stemEndsWithVowel: true` where the registered base ends in `ı, i, u, ü`) introduces **zero unconstrained stem guessing** while immediately fixing locative, ablative, dative, and accusative recognition for all Turkish compound terms!

#### Gap 2: Compound Plural Placement (`-ları / -leri` Replacing Possessive `-(s)ı / -(s)i / -(s)u / -(s)ü`)
- When a Turkish noun compound is pluralized, the plural morpheme `-lar/-ler` is inserted **before** the possessive suffix `-(s)ı/i`, causing the buffer `s` to drop:
  - Singular citation form in library: `"bağışıklık sistemi"`, `"hücre kültürü"`, `"sitokin fırtınası"`
  - Plural form in text: `"bağışıklık sistemleri"` (stem `"bağışıklık sistem"` + `-leri`), `"hücre kültürleri"` (stem `"hücre kültür"` + `-leri`), `"sitokin fırtınaları"` (stem `"sitokin fırtına"` + `-ları`), plus oblique cases (`"bağışıklık sistemlerinde"`, `"hücre kültürlerinden"`).
- Simply stripping `-leri` from `"bağışıklık sistemleri"` yields `"bağışıklık sistem"`, which does not match `"bağışıklık sistemi"` in `byLowerText`!
- **Deterministic Closed-Lexicon Solution:** When `buildMorphologyIndex` indexes a multi-word Turkish expression ending in `-(s)ı / -(s)i / -(s)u / -(s)ü`, it can pre-compute its deterministic compound-plural stem alternates (`-sı -> -ları`, `-si -> -leri`, `-su -> -ları`, `-sü -> -leri`, and post-consonant `-ı/-u -> -ları`, `-i/-ü -> -leri`) directly in the closed index!

#### Gap 3: Stem-Final Voiceless Stop Lenition / Softening (*Ünsüz Yumuşaması*: `p→b`, `ç→c`, `t→d`, `k→ğ/g`)
- Turkish nouns ending in `p, ç, t, k` regularly voice their final consonant before a vowel-initial suffix (`-(I)n`, `-(y)A`, `-(y)I`, `-(s)I`):
  - `"ilaç"` &rarr; `"ilacın"`, `"ilaca"`, `"ilacı"`
  - `"kapak"` (*valve*) &rarr; `"kapağın"`, `"kapağa"`, `"kapağı"`
  - `"kemik"` (*bone*) &rarr; `"kemiğin"`, `"kemiğe"`, `"kemiği"`
  - `"kronik enflamatuvar yanıt"` &rarr; (many loan/native stems soften, e.g., `"lenfosit"` / `"метоt"` / `"peptit"` &rarr; `"peptidin"`).
- **Deterministic Closed-Lexicon Solution:** Because `buildMorphologyIndex` knows every registered Turkish term in advance, for any registered term ending in `p, ç, t, k`, `buildMorphologyIndex` can register its softened stem key (`b, c, d, ğ`) in a secondary map `bySoftenedLowerText` valid **only** for vowel-initial suffixes (`genitive`, `dative`, `accusative`, `possessive`). This preserves 100% determinism and zero free-form guessing.

#### Gap 4: Apostrophe-Attached Suffixes on Registered Symbols (`p53'ün`, `TNF-α'nın`, `CD4+'da`)
- Currently, when a Turkish sentence contains `"p53'ün ekspresyonu"` or `"TNF-α'da artış"`, the tokenizer keeps `"p53'ün"` as one token (`turkish-tokenizer.ts:154-169`).
- `AhoCorasickRegisteredMatcher` matches `"p53"` inside `"p53'ün"` with `boundary: 'apostrophe-attached'`.
- In `turkish-morphology.ts:601-618`, `analyzeTurkishMorphologyAndExact` accepts `boundary === 'valid' || boundary === 'apostrophe-attached'`, so `"p53"` **is** matched in WP07 (`/turkish`)!
- **However, in WP01/WP02 (`/extraction`) and WP06 (`/writing-qa`)**, `extraction.ts:163` and `writing-qa-terminology.ts:241` require `m.boundary === 'valid'`, which **rejects** `boundary === 'apostrophe-attached'`! Consequently, in `/writing-qa` (`bilingual-pair` mode), if the English source says `"p53 expression"` and the Turkish target says `"p53'ün ekspresyonu"`, **WP06 Bilingual QA fails to recognize `"p53"` in `"p53'ün"` and emits a false `bilingual-missing-target-term` warning**!
- **Remediation:** In `writing-qa-terminology.ts` (when scanning Turkish text or `{ kind: 'shared' }` symbols in Turkish text), treat `boundary === 'apostrophe-attached'` as a valid match when followed by a valid Turkish case suffix after the apostrophe (`'ün`, `'nın`, `'da`, `'de`, `'dan`, `'den`, `'ya`, `'ye`, `'e`, `'a`, `'ı`, `'i`, `'u`, `'ü`).

---

## 4. Academic Writing, Phrasebank, and Editorial QA Research (`CONFIRMED-SOURCE`)

### 4.1 Strengths of the WP05 + WP06 Architecture
- **Orthogonal Separation of Scientific Fact vs. House Style:** TermForge rightly distinguishes canonical terminology (`Concept`/`Expression`/`Assertion` in `/library`) from rhetorical phrasing and house style (`PhraseEntry`/`EditorialRule`/`EditorialProfile` in `/phrasebank`).
- **Protected Canonical Overlap Suppression (`writing-qa-editorial.ts:323-339`):** If a house-style rule accidentally collides with a user-confirmed canonical scientific term in the manuscript, WP06 suppresses `suggestedForm` (`suggestedForm: null`, `protectedOverlap: true`) so an editorial style rule can never corrupt verified scientific nomenclature.
- **Explicit Conflict Detection (`editorial-profiles.ts:102-194`):** Detects duplicate targets, contradictory replacements, chained replacements (`A -> B` and `B -> C`), and disallow-vs-prefer contradictions.

### 4.2 High-Value Scientific Writing & QA Capabilities Currently Missing (`EXPLORATORY-PROPOSAL`)
1. **First-Mention Abbreviation / Acronym Discipline Check (Single-Document QA):**
   - One of the most frequent copyediting defects in scientific manuscripts (both English and Turkish) is using an abbreviation (`"PDLSC"`, `"TNF-α"`, `"ELISA"`) before defining its full form on first mention, or re-defining it multiple times across sections.
   - Because `/library` links alternative expressions (full form and abbreviation) under the same `conceptId`, WP06 can deterministically check whether a concept with both a full form and an abbreviation introduces them together on first mention in the manuscript body!
2. **Whole-Manuscript Automatic IMRaD Heading Segmentation (`F-06`):**
   - Segmenting Markdown documents by `# Introduction / Giriş`, `# Methods / Yöntem`, `# Results / Bulgular`, and `# Discussion / Tartışma` allows WP06 to audit an entire paper in a single click while applying section-specific editorial rules (`methods` vs `results` vs `discussion`) and surfacing section-appropriate phrasebank suggestions.
3. **Discourse-Function Coverage & Tense/Voice Advisory in IMRaD Sections:**
   - Using WP05's 10 `RhetoricalFunction` categories (`introduction-background`, `introduction-gap`, `purpose-objective`, `methods-procedure`, `methods-analysis`, `results-reporting`, `results-comparison`, `discussion-interpretation`, `discussion-limitation`, `conclusion-implication`), `/writing-qa` can show a **Section Rhetorical Map** highlighting whether a draft `# Discussion` section includes a `discussion-limitation` phrase or whether `# Introduction` includes a `purpose-objective` statement.

---

## 5. Measurable Scientific Evaluation Design for Gate G5 (`EXPLORATORY-PROPOSAL`)

Per `docs/evaluation/G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md`, Gate G5 (`Scientific & Linguistic Accuracy Holdout Protocol`) is currently `NOT ESTABLISHED`. Existing unit tests (`tests/unit/s2-comparison.test.ts`, `writing-qa-oracle.test.ts`, `turkish-oracle.test.ts`) already provide the statistical mechanics (`evaluateExtraction`, `compareExtractionMethods` with 1,000-iteration bootstrap 95% CIs and two-sided exact binomial sign tests in `src/application/evaluation.ts`), but they run only on tiny project-authored synthetic fixtures.

To evaluate whether changes to extraction, ranking, Turkish morphology, or Writing QA genuinely improve scientific accuracy and reduce reviewer workload, we propose a **three-part measurable G5 protocol**:

### 5.1 Stratified Holdout Corpus Architecture (Zero Source-Code Leakage)
Construct an immutable, versioned holdout benchmark corpus (initially synthetic-expert-authored prior to G4, and public open-access PMC/TÜBİTAK ULAKBİM CC-BY abstracts once G4 is authorized) stratified across three sub-corpora:
1. **Corpus G5-EN (English Biomedical & Technical Abstracts — 30 documents, ~7,500 words):** Annotated with exact `[start, end)` gold concept spans, split into *in-lexicon registered terms*, *nested expansion terms*, *inflected plural/case variants*, and *symbol/Greek/hyphenated designations*.
2. **Corpus G5-TR (Turkish & Mixed EN/TR Scientific Texts — 30 documents, ~7,500 words):** Annotated with gold spans covering (a) uninflected base terms, (b) bare-root inflected terms (`-da, -dan, -lar, -ın`), (c) 3rd-person possessive compound inflections with pronominal-`n` (`-nda, -ndan, -na, -nı`) and compound plurals (`-ları/-leri`), (d) stem-softened inflections (`k→ğ, p→b, ç→c, t→d`), (e) apostrophe-suffixed symbols (`p53'ün`, `TNF-α'da`), and (f) true homographs (`yüz`, `bağ`, `kök`).
3. **Corpus G5-QA (Paired EN/TR Translation Segments & Seeded Manuscript Defects — 50 segment pairs + 10 full IMRaD drafts):** Seeded with known ground-truth terminology inconsistencies, deprecated variants, inflected valid Turkish translations (negative controls that must **not** trigger false warnings), numeric/unit mismatches (`5.2%` vs `%5,2`), and section-scoped style violations.

### 5.2 Primary Quantitative Metrics & Acceptance Thresholds

| Metric Category | Specific Metric Definition | Baseline vs. Target Comparison |
|---|---|---|
| **Span Extraction & Morphology Recall / Precision** | Exact UTF-16 Span Micro/Macro Precision ($P$), Recall ($R$), and $F_1$ (via `evaluateExtraction`), reported separately for: (1) Exact Registered Tier, (2) Morphology Hypothesis Tier, and (3) Unknown Candidate Discovery Tier. | Paired bootstrap 95% CI ($\Delta F_1$) and exact sign test ($p < 0.05$) comparing `tr-morph-v1` vs. `tr-morph-v2` (with pronominal-`n`, compound plurals, stem softening, and `F-02` fix). |
| **Bilingual QA False-Warning Rate (Negative Control Specificity)** | $\text{FWR}_{\text{TR}} = \frac{\text{False } \texttt{bilingual-missing-target-term} \text{ warnings on valid inflected TR targets}}{\text{Total valid inflected TR target occurrences}}$ | Current baseline on inflected compound targets: $\text{FWR}_{\text{TR}} \approx 100\%$ (`F-04`). Target with WP07 morphology bridge: $\text{FWR}_{\text{TR}} \le 10\%$ with $0\%$ increase in false negatives on truly omitted target terms. |
| **Ranking Utility (Top-$K$ Precision & Mean Average Precision)** | $\text{Precision}@K$ ($K \in \{10, 25, 50\}$) and $\text{MAP}$ across candidate groups under `frequency`, `c-value`, and `specificity` ranking modes. | Evaluates how many of the top 25 ranked candidates presented on Page 1 of `CandidateTable` are true domain terms vs. non-terminological noun phrases. |
| **Reviewer Workload & Time-to-Curate Efficiency** | (1) **Clicks-per-Accepted-Concept** ($\text{CPC}$), (2) **Re-Analysis Runs per Document** ($\text{RRD}$), and (3) **False-Candidate Rejection Ratio** (candidates inspected per valid concept committed). | Current `/extraction` UI requires $\text{RRD} = N_{\text{accepted}}$ re-analyses per document (`F-01`). Target with Staged Review Cart + Same-Session Sync: $\text{RRD} = 1$ (an $N\times$ reduction in re-analysis runs and $>60\%$ reduction in clicks per curated document). |
