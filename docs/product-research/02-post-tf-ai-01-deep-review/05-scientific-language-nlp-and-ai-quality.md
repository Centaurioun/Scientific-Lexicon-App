# 05 — Scientific Language, NLP, Academic Quality, and AI Effectiveness (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** First-principles evaluation of TermForge's scientific notation protection, domain neutrality, English & Turkish NLP/morphology (`S1/S2`, `tr-morph-v2`), academic Markdown/document parsing, generative AI packet engineering & token economics, local `EmbeddingGemma 2` hybrid RRF retrieval, and concrete empirical Gate G5 evaluation design.

---

## 1. Scientific Notation Protection: Structural Gaps Behind a Hardcoded Guard

Protecting exact scientific notation (`p53` vs `P53`, `CO` vs `Co`, `pH` vs `PH`, `mM` vs `MM`, `TNF-α`, `Ca²⁺`) is one of TermForge's defining scientific promises. Direct source audit (`CONFIRMED-SOURCE`) reveals **two critical failures** in the current implementation:

### 1.1 Universal Scientific Symbols Demoted as Noise (`candidate-quality.ts:558-563`)
In `src/application/candidate-quality.ts:558-563`, short 2–3 character mixed-case symbols without digits or all-caps structure — including **`pH`, `pKa`, `kDa`, `mM`, `µM`, `mL`, `IgG`, `IgA`, `IgM`** — fall into the short-token penalty branch and are demoted to `low-priority-fragment-or-noise` ("Short Unconfirmed Token"). In chemistry, biochemistry, immunology, and clinical medicine, `pH`, `pKa`, and `kDa` are foundational canonical units/symbols, never noise.

### 1.2 Hardcoded 4-Pair Protection Guard (`shared-terminology-review.ts:76-206`)
`verifyProtectedScientificNotation` currently guards only **4 literal pairs** (`p53/P53`, `Co/CO`, `CD4+/CD4++`, `Fe2+/Fe3+`) plus a coarse boolean check for *any* Greek character. This allows dangerous AI mutations to pass silently:

| Mutation Class | Example Input → AI Mutation | Current Guard Outcome (`CONFIRMED-SOURCE`) | Scientific Consequence |
|---|---|---|---|
| **Case-sensitive SI / Chemical units** | `pH` → `PH`; `mM` → `MM`; `mW` → `MW`; `NO` (nitric oxide) → `No` | **MISSED (passes)** | 10⁹× unit error (`mW` milliwatt vs `MW` megawatt) or chemical corruption |
| **Partial Greek letter loss** | `TNF-α and IL-1β` → `TNF-α and IL-1beta` | **MISSED (passes)** — because `α` still satisfies "contains ≥1 Greek char" | Inconsistent nomenclature inside multi-cytokine labels |
| **Charge / Valence / Subscript drift** | `Ca²⁺` → `Ca2+`; `Cu+` → `Cu2+`; `H₂O₂` → `H2O2`; `O₂⁻` → `O2-` | **MISSED (passes)** | Oxidation state / reactive oxygen species falsification |
| **Gene / Protein capitalization** | `BRCA1` (human) ↔ `Brca1` (mouse); `mRNA` → `MRNA`; `siRNA` → `SIRNA` | **MISSED (passes)** | Violates HGNC/MGI biological nomenclature standards |
| **Turkish `I`/`ı`/`İ`/`i` corruption** | `İMM` → `IMM`; `Işın` → `Isin` | **MISSED (passes)** | Breaks Turkish clinical abbreviations & diacritics |
| **Staging bypass** | All staged targets (`staging-ai-review.ts:636`) | **MISSED** (`hasProtectedExpressions: false` hardcoded) | Staged protected terms receive zero protection hint |

### 1.3 Proposed Structural Scientific-Token Invariant Engine (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed)
Replace literal pair checks with **5 compositional invariants** verified on every AI proposal and canonical edit:
1. **Greek Character Multiset Parity:** Exact count of every Greek code point (`[\u0370-\u03FF]`) in the source symbol must be preserved unless explicitly flagged as a deliberate transliteration edit.
2. **Charge / Valence / Subscript Token Parity:** Extract ionic/valence/subscript tokens (`[+-]{1,2}`, `[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+`, `[₀₁₂₃₄₅₆₇₈₉]+`, `(?:Fe|Cu|Ca|Mg|Zn|Mn|Na|K)\d?[+-]`) and block silent oxidation-state or Unicode-script degradation.
3. **SI Prefix & Chemical Symbol Case Lock:** Exact case lock for SI/biochemical prefixes (`pH`, `pKa`, `kDa`, `mM`, `µM`, `nM`, `pM`, `mW`, `MW`, `ms`, `MS`, `CO`, `Co`, `NO`, `No`, `mRNA`, `miRNA`, `siRNA`, `cDNA`, `qPCR`, `IgG/A/M/E/D`).
4. **Mixed-Case Biological Nomenclature Lock:** Flag any case mutation on tokens matching `^[a-z]{1,2}[A-Z][A-Za-z0-9-]*$` (`p53`, `kDa`, `mRNA`, `cFos`, `pH`) or `[A-Z]+[a-z]+\d+` (`Brca1`, `Sox2`).
5. **Propagate Protection Uniformly:** Compute `hasProtectedExpressions` identically across Discover, Saved Lexicon, AND Staging (`staging-ai-review.ts`, `staging-promotion.ts`).

---

## 2. Domain Neutrality vs. Periodontology Overfitting (`TF2-F-016`)

`OWNER-REQUIREMENTS.md` explicitly states: *"dentistry/periodontology validation domains not exclusive."* Yet direct source inspection (`CONFIRMED-SOURCE`) proves periodontology overfitting is embedded in production scoring:
1. `src/features/extraction/ExtractionWorkspace.tsx:199` initializes `researchField` to `'Periodontology / dentistry'`.
2. `src/application/candidate-quality.ts:214-225` boosts candidates matching `SCIENTIFIC_AFFIX_PATTERN` containing hardcoded dental stems (`periodont|gingiv|alveol|crevicular`).
3. `src/application/candidate-quality.ts:311-312` embeds synthetic test phrases (`synthetic\s+cohort|illustrative`) inside `STUDY_LOCAL_LABEL_PATTERN` in production code.

**Impact across non-dental disciplines:**
- **Oncology / Molecular Biology:** Terms like `immune checkpoint blockade`, `tumor microenvironment`, `KRAS G12C`, `p53`, `kDa` lack the dental affix boost, and `kDa`/`pH` are actively penalized as noise.
- **Physics / Materials Science / Engineering:** `band gap`, `phonon scattering`, `mW`, `µm`, `ΔG`, `Young's modulus` suffer lower priority and Unicode Greek/unit blind spots.
- **Social Sciences / Linguistics / Law:** Turkish terms with initial `İ` (`İçin`, `İstatistiksel`, `İktisadi`) fail stopword checks (`candidate-quality.ts:363` uses `.toLowerCase()`), and Turkish uppercase acronyms (`TÜBİTAK`, `YÖK`, `ÇAP`) fail the ASCII+3-Greek acronym regex (`candidate-quality.ts:542`).

**Solution:** Decouple universal scientific-structure heuristics (multi-word statistical C-Value, hyphenated compounds, Greek/SI/alphanumeric symbols, Latin/Greek scholarly morphology) from optional, user-selectable **Domain Profile Packs** (`General Science`, `Biomedical & Clinical`, `Dentistry & Periodontology`, `Physical Sciences & Engineering`, `Humanities & Social Sciences` — see `TF2-N-004`).

---

## 3. English & Turkish NLP, Morphology & Academic Document Parsing Audit

### 3.1 What Improved Since `TF-RESEARCH-01` (Genuine Progress — `CONFIRMED-SOURCE`)
- **`tr-morph-v2` (`turkish-morphology.ts`):** Successfully resolved `F-02` (user-confirmed protected expressions now participate with `protectedByAssertion: true`) and `F-03` (added pronominal-`n` oblique cases `-nda/-ndan/-na/-nı`, possessive compound plurals `-larında/-lerinden`, and stem consonant softening `p→b, ç→c, t→d, k→ğ`).
- **Bilingual QA Morphology Bridge (`writing-qa-bilingual.ts`):** Successfully resolved `F-04` by invoking `analyzeTurkishMorphologyAndExact` on Turkish targets.
- **Academic Markdown Dialect (`markdown.ts`, `md-academic-v1`):** Successfully delivered `REC-14` with opt-in exclusion of `$inline$`, `$$display$$`, Pandoc `[@cite]`, and `\cite{}`/`\ref{}` commands while preserving exact UTF-16 prose spans!

### 3.2 Remaining Linguistic & Parsing Gaps (`CONFIRMED-SOURCE`)
1. **English S2 extraction & `O(A*T)` acronym scan (`scientific-candidates.ts:468`):** S2 phrase chunking remains English-only and performs an unbounded backward linear token scan per parenthetical acronym. Turkish multi-word term discovery relies primarily on frequency/exact matching rather than Turkish noun-compound (`belirtisiz isim tamlaması`, e.g., `bağışıklık sistemi`, `hücre dışı matriks`, `akış sitometrisi`) head-final patterns.
2. **Whole-manuscript IMRaD auto-segmentation still missing (`writing-qa-engine.ts:154,262,378`, `TF2-F-018`):** `F-06` was never implemented; single-document QA under `declaredSection: 'all'` still skips section-scoped editorial rules, and `writing-qa-engine.ts:55` still emits an outdated disclosure claiming Turkish morphology is deferred to WP07.
3. **Turkish `.toLowerCase()` & acronym bugs in candidate scoring (`candidate-quality.ts:363, 542`, `TF2-F-016`):** Turkish `İ` lowercases to `'i\u0307'` (decomposed combining dot), bypassing NFC stopwords; uppercase Turkish letters (`ÇĞİÖŞÜ`) are excluded from acronym detection.
4. **No first-mention abbreviation discipline check (`REC-13` still open):** Academic manuscripts frequently use an undefined abbreviation (e.g., `PDLSC` in Methods before defining `periodontal ligament stem cell (PDLSC)` in Results); TermForge has canonical `abbreviation` roles but does not check first-mention introduction order in `/writing-qa`.
5. **DOCX & PDF ceiling (`extraction.ts:240-242`, `TF2-F-024`):** Scholars work primarily in `.docx` (Word/journals) and `.pdf` (published papers). Manual copy-paste strips heading structure, breaks hyphenated line wraps (`in-flam-mation`), and drops table boundaries.

---

## 4. Generative AI Packet Engineering, Context Quality & Quota Efficiency (`CONFIRMED-SOURCE`)

Evaluating whether TermForge's AI integration actually produces high-accuracy, cost/allowance-efficient scientific terminology review exposes **five high-impact engineering flaws**:

| Flaw | Exact Source Location | Root Issue | Effect on AI Quality & Latency |
|---|---|---|---|
| **1. `±50`-char mid-word context snippets** | `discover-ai-review.ts:875-877` | Slices only 50 characters left/right of the *first* occurrence | Truncates sentences mid-word; model cannot disambiguate polysemous terms (e.g., `plaque` in cardiology vs periodontology vs virology) |
| **2. 120-concept dump in Packet 1, zero in Packets 2..N** | `discover-ai-review.ts:1073, 1454` | Packet 1 carries up to 120 arbitrary Lexicon concepts (~10× token overhead), while Packets 2..N drop `lexiconConcepts` entirely | Causes slow P0/Discover timeouts on Packet 1 AND inconsistent synonym/duplicate decisions on Packets 2..N |
| **3. Saved Lexicon sibling blindness** | `saved-lexicon-review.ts:650-696` | Sends ONLY the batch's own target concepts in `lexiconConcepts` | AI cannot detect that a target concept duplicates or overlaps an existing sibling concept outside the current batch |
| **4. Unchecked Gemini truncation salvage** | `ai-provider-transport.ts:932-990` | Ignores `finishReason: 'MAX_TOKENS'` and salvages partial JSON with HTTP 200 | Silently loses trailing candidate groups without triggering retry |
| **5. Missing structured output format on SIWC + `output[0]` assumption on OpenAI API** | `siwc-runtime.ts:618-623, 1001-1022`; `ai-provider-transport.ts:1144-1148` | SIWC omits `text: { format: { type: 'json_object' } }` and rejects prose preambles; OpenAI API assumes `output[0]` is message (not reasoning) | Causes avoidable 502 `MALFORMED_MODEL_JSON` failures on reasoning models |

### Proposed High-Precision, Low-Token Packet Architecture (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed)
1. **Sentence-Bounded Context Windows:** Extract `1–2` complete sentences (bounded to `<= 320` chars) around up to 2 distinct occurrences per candidate group, preserving sentence boundaries instead of raw `±50` char slices.
2. **Per-Packet Relevant-Neighbor Retrieval (Top-K):** For EVERY packet (1..N) across Discover, Saved Lexicon, AND Staging, attach ONLY the top `15–25` lexically + semantically closest canonical Lexicon concepts (computed locally via existing hybrid RRF!) instead of 120 arbitrary concepts in Packet 1 and 0 in Packets 2..N. This cuts Packet 1 payload size by **~60–75%**, directly reducing live Discover latency/timeout risk while *improving* duplicate/homonym accuracy on Packets 2..N and Saved Lexicon!
3. **True Deterministic `packetDigest`:** Exclude `exportedAtIso` from the hashed payload (`saved-lexicon-review.ts:699`, `staging-ai-review.ts:691`) so identical review inputs produce identical digests across sessions for clean caching and consent verification.
4. **Adaptive Packet Sizing on `MAX_TOKENS`:** Fail closed on `finishReason !== 'STOP'` (`TF2-F-004`) and offer 1-click "Split failed packet (20 → 10 groups) & retry" without losing completed packets.

---

## 5. Local `EmbeddingGemma 2` & Hybrid RRF Retrieval Assessment

- **What works well (`CONFIRMED-SOURCE`):** Pinned 9-file ONNX Q4 manifest (`206,729,315` bytes), zero weights in Git, loopback-only local directory reuse (`~/embeddinggemma-2-onnx`), strict task-pair compatibility (`hybrid-retrieval.ts`), separate opt-in derived cache (`termforge-derived-semantic-v1`), and honest advisory separation (never auto-merging concepts on cosine similarity).
- **Two Under-Leveraged Opportunities & One Bottleneck:**
  1. **Main-thread blocking (`TF2-F-020`):** `transformers-embeddinggemma2.ts` disables Web Worker proxying (`wasm.proxy = false`, `numThreads = 1`). Moving ONNX inference into a dedicated Web Worker eliminates UI jank on non-WebGPU laptops (`TF2-N-005`).
  2. **Under-used for AI context selection:** TermForge already builds a local hybrid RRF index (`hybrid-retrieval.ts`), yet `saved-lexicon-review.ts` and `discover-ai-review.ts` do not use it to pick the top-K relevant Lexicon siblings per AI packet! Connecting local RRF to AI packet neighbor selection delivers immediate accuracy + latency wins with zero extra paid API calls.
  3. **No Gate G5 empirical benchmark yet (`COVERAGE-GAP / NOT-RUN`):** Whether dense RRF retrieval actually outperforms lexical BM25/trigram matching on bilingual EN/TR scientific terminology remains empirically unmeasured.

---

## 6. Concrete Gate G5 Empirical Scientific Evaluation Protocol (`CONCEPTUAL-PROPOSAL`)

Gate G5 (`Scientific Holdout Accuracy`) remains **NOT ESTABLISHED**. To move beyond synthetic smoke tests without touching private Owner corpora, we propose a **reproducible, multi-domain, stratified holdout evaluation suite** (`TF2-I-018`):

| Holdout Stratum | Synthetic Multi-Domain Corpus Composition (Non-Dentistry Included) | Primary Metrics & Pass Thresholds (Proposed) |
|---|---|---|
| **G5-S1: Notation & Symbol Integrity** | 120 adversarial pairs across chemistry, molecular biology, physics, medicine (`pH/PH`, `kDa`, `pKa`, `mM/MM`, `TNF-α + IL-1β`, `Ca²⁺`, `H₂O₂`, `BRCA1/Brca1`, `TÜBİTAK`, `İMM`) | **100% recall** on notation-corruption guard; **0% false noise demotion** on SI/biochemical symbols |
| **G5-S2: Multi-Domain Term Discovery** | 15 synthetic EN/TR abstracts across 5 fields (oncology, cardiology, periodontology, materials science, linguistics) with gold term spans | Macro $F_1$ across non-dental fields within **±3% of dental $F_1$** (proving domain bias removal); bootstrap 95% CI |
| **G5-S3: Turkish Morphology & Bilingual QA** | 200 paired EN/TR scientific sentences covering all 6 Turkish cases, pronominal-`n`, compound plurals, lenition, apostrophe symbols (`p53'ün`, `TNF-α'da`) | Turkish bilingual false-warning rate $\text{FWR}_{\text{TR}} \le 5\%$ (paired sign test vs exact baseline) |
| **G5-S4: Local Hybrid RRF vs Lexical Retrieval** | 150 cross-lingual & synonym query pairs (EN query → TR concept, abbreviation → full form, morphological variant → canonical base) | Statistically significant Recall@5 / MRR lift of Hybrid RRF over exact/lexical-only baseline (paired bootstrap $p < 0.05$) |
| **G5-S5: AI Review Grounding & Reviewer Load** | Controlled offline replay of malformed/truncated/hallucinated/accurate AI responses (50 targets) | **0%** ungrounded/truncated admissions (`finishReason !== 'STOP'`); **0%** working-value erasure on AI rejection; measured reviewer clicks-per-concept (CPC) |

---

*Next report:* [06 — Existing Capability Improvements, Simplification, Consolidation, and SUG-01/SUG-02 Dispositions](./06-existing-capability-improvements-and-consolidation.md)
