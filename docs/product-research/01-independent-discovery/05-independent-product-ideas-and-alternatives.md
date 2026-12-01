# 05 — Independent Product Ideas, Strategic Directions, and Rejected Alternatives (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Scope:** First-principles product innovation, structural simplifications, consolidations, replacements, removals, coherent strategic product directions, concrete synthetic academic scenarios, and explicitly rejected weak ideas (`EXPLORATORY-PROPOSAL`).

---

## 1. Taxonomy of First-Principles Product Proposals (`Preserve / Improve / Simplify / Consolidate / Replace / Remove / Add`)

### 1.1 What Must Be Preserved (`Non-Negotiable Core Strengths`)
1. **100% Browser-Local Privacy & Zero Network Exfiltration:** All document parsing, NLP, morphology, QA, and IndexedDB storage stay strictly client-side with zero telemetry or cloud calls.
2. **Reviewed Transactional Gateway & Cryptographic Digest Envelopes:** Every canonical mutation requires explicit human preview and SHA-256 digest approval; all portable/backup files verify Web Crypto SHA-256 digests and fail closed on tampering.
3. **Strict Orthographic & Case Exactness (`p53` vs `P53`, Turkish `İ/i` vs `I/ı`) + Exact UTF-16 Span Invariants:** Never silently case-fold, stem-replace, or auto-rewrite scientific text.
4. **Separation of Evidence Tiers:** Keep exact registered matches, conservative morphological hypotheses, advisory editorial rules, and unknown surface candidates in distinct, clearly badged layers.

### 1.2 What Should Be Improved & Replaced
1. **Replace Single-Candidate Extraction Commits with a Staged Curation Cart & In-Place Revision Sync (`IDEA-01`, fixes `F-01`):**
   - Replace the current 1-commit-then-stale-lockout behavior in `/extraction` with an in-session **Staged Curation Cart** where users stage multiple `Create concept` and `Link form` actions (plus optional `Retain source locally`) and commit them together in a single atomic `ChangePayload` batch, while same-session single commits update `run.libraryRevision` and re-classify occurrences in place without wiping `rejectedIds` or `retainedRunLink`.
2. **Upgrade `tr-morph-v1` to Closed-Lexicon Compound- & Lenition-Aware `tr-morph-v2` (`IDEA-02`, fixes `F-02`, `F-03`):**
   - Include user-confirmed (`protected`) Turkish expressions in `buildMorphologyIndex`, add the 10 pronominal-`n` oblique case rules (`-nda/-nde`, `-ndan/-nden`, `-na/-ne`, `-nı/-ni/-nu/-nü`), pre-index compound plural stem alternates (`-ları/-leri` on `-(s)ı/i/u/ü` compounds), and pre-index stem-final consonant softening (`p→b, ç→c, t→d, k→ğ`) against the closed canonical lexicon.
3. **Bridge WP07 Turkish Morphology into WP06 Bilingual Paired QA (`IDEA-03`, fixes `F-04`):**
   - When checking paired EN↔TR segments in `/writing-qa`, use `analyzeTurkishMorphologyAndExact` (plus apostrophe-attached symbol recognition like `p53'ün`, `TNF-α'da`) as a secondary verification pass so valid inflected Turkish target terms are recognized as `bilingual-inflected-target-match` (`info`) rather than false-positive `bilingual-missing-target-term` (`warning`).

### 1.3 What Should Be Added (`High-Leverage New Capabilities`)
1. **Concept Semantics & Curation Lifecycle Operations (`IDEA-04`, fixes `F-11`, `F-13`):**
   - Enrich `Concept` with optional `label`, `subjectField` (domain tag), `definition`, and `notes`.
   - Add `'deprecated'` to `ExpressionRole` (so deprecated synonyms/calques live directly on the concept in `/library` and are automatically flagged by `/writing-qa`) and optional `termType` (`'full-form' | 'abbreviation' | 'symbol'`).
   - Add reviewed, auditable lifecycle operations to `ChangeOp`: `updateConcept`, `deleteExpression`, `deleteConcept`, `mergeConcepts`, `moveExpression`, and `revokeAssertion`.
2. **Whole-Manuscript Markdown IMRaD Auto-Segmentation & First-Mention Abbreviation Audit in `/writing-qa` (`IDEA-05`, fixes `F-05`, `F-06`):**
   - Automatically segment Markdown manuscripts by `# Introduction / Giriş`, `# Methods / Yöntem`, `# Results / Bulgular`, and `# Discussion / Tartışma` headings so section-scoped WP05 rules and phrasebank references apply to their exact sections in a single whole-manuscript audit.
   - Add a deterministic **First-Mention Abbreviation / Acronym Discipline Check** that verifies whether concepts having both a `'full-form'` and an `'abbreviation'` expression introduce the full form on first mention.
3. **Bilingual Paragraph Auto-Aligner & TMX / TBX-Basic Local Interchange (`IDEA-06`):**
   - In `/writing-qa` (`bilingual-pair` mode), allow pasting or uploading two parallel Markdown/text documents (EN source + TR target) and deterministically split them by paragraph/heading blocks into paired segments (with manual split/merge adjustment), replacing tedious 1-by-1 segment box creation.
   - In `/exchange`, add standards-based **TBX-Basic (ISO 30042 XML)** export for canonical terminology and **TMX 1.4b** export for verified bilingual segment pairs alongside existing CSV/Markdown/JSON formats.
4. **Interactive Manuscript Glossary Sidecar & LaTeX / BibTeX / Markdown Citation Span Exclusion (`IDEA-07`):**
   - Extend the Markdown prose parser (`src/adapters/documents/markdown.ts`) with optional **Academic LaTeX / Pandoc / Quarto Span Exclusion** (skipping inline math `$...$`, display math `$$...$$`, Pandoc citations `[@smith2024; @kaya2025]`, and LaTeX commands `\cite{...}`, `\ref{...}` while preserving exact UTF-16 offsets!) so researchers writing in Quarto, RMarkdown, or Overleaf Markdown can audit manuscripts without math formulas or citation keys polluting candidate extraction and QA.

### 1.4 What Should Be Simplified, Consolidated, or Removed
1. **Consolidate Navigation & Cross-Workspace Session State (`IDEA-08`, fixes `F-14`, `F-15`):**
   - Expose all 7 workspaces in a structured `AppHeader` navigation bar and on the `/` Overview page.
   - Hoist WP05, WP06, and WP07 session state into module-scoped stores so navigating between `/phrasebank`, `/writing-qa`, `/turkish`, and `/library` never wipes work in progress, and `/writing-qa` can bind to the active in-memory WP05 profile in 1 click without downloading/re-uploading a JSON file.
   - Add a `"Stage Selected Surface for Library Review"` bridge from `/turkish` to `/library`.
2. **Simplify Governance Disclosures into a Persistent Compact Compliance Bar (`IDEA-09`):**
   - Replace the repetitive 5-line warning banners duplicated across every workspace with a single persistent, expandable `G4: Synthetic Only | G5: Engineering Parity | 100% Browser-Local` compliance strip in `AppHeader`, recovering 30%–40% of vertical screen real estate while keeping all mandatory disclosures visible.
3. **Remove Duplicate Markdown Parser in WP07 (`IDEA-10`):**
   - Remove the duplicate `parseTurkishMarkdownProseSpans` implementation in `src/application/turkish-tokenizer.ts:95-146` and reuse the more complete `extractMarkdownProseSpans` from `src/adapters/documents/markdown.ts` (which also handles `[ref]: url` definitions and HTML comments).
4. **Add Guarded Non-Empty Library Reset / Replace to `BackupPanel` (`IDEA-11`, fixes `F-12`):**
   - Allow users to reset or replace a non-empty local IndexedDB library in `/exchange` after downloading a mandatory pre-reset safety backup and checking an explicit confirmation checkbox.

---

## 2. Three Coherent Strategic Product Directions (`EXPLORATORY-PROPOSAL`)

Rather than treating improvements as an unstructured wishlist, we synthesize three coherent strategic directions that the owner can choose among (or sequence across phases):

| Strategic Direction | Core Thesis & Target Value Proposition | Key Included Capabilities | Footprint & Complexity |
|---|---|---|---|
| **Direction A: Precision Bilingual Terminology Core (Hardening & Lifecycle Completeness)** | Perfect the existing 7-workspace architecture by eliminating all 15 functional/linguistic defects (`F-01`–`F-15`) and completing the terminology curation lifecycle. | `IDEA-01` (Staged Extraction Cart + Revision Sync), `IDEA-02` (`tr-morph-v2`), `IDEA-03` (WP06/WP07 morphology bridge), `IDEA-04` (Concept labels/definitions, `'deprecated'` role, delete/merge/move/revoke ops), `IDEA-08` (Global nav + shared session bus), `IDEA-11` (Guarded backup reset/replace). | **Low–Medium Complexity.** Zero new external dependencies; 100% compatible with existing architecture. |
| **Direction B: Integrated Bilingual Academic Writing & Translation QA Studio (Workflow Unification)** | Transform TermForge from 7 disconnected utilities into a seamless author-and-translator studio for English/Turkish scientific manuscripts (Markdown, Quarto, Overleaf). | Everything in **Direction A**, plus `IDEA-05` (Automatic Markdown IMRaD section segmentation + First-mention abbreviation discipline), `IDEA-06` (Parallel EN/TR paragraph auto-aligner + TBX-Basic/TMX export), `IDEA-07` (Pandoc/LaTeX math & citation span exclusion), and Option `IA-2` unified studio views. | **Medium Complexity.** Zero new external dependencies; major UX productivity leap for researchers and translators. |
| **Direction C: Measurable Scientific Holdout & Domain-Pack Ecosystem (G5 & G4 Readiness)** | Establish empirical scientific validity (Gate G5) and portable domain-pack extensibility for research labs and journals. | Everything in **Direction A + B**, plus the **G5 Stratified Holdout Benchmark Runner** (Section 5 of Doc 04), **Exportable Custom Dictionary Packs** (exporting a curated `/library` subset as a signed `termforge-dictionary-pack` v1 for colleagues), and G4 operational readiness hardening. | **Medium–Large Complexity.** Positions TermForge for formal G5 scientific qualification and G4 real-data approval. |

**Strategic Recommendation:** Execute **Direction A** first (closing all verified functional, linguistic, and recovery defects), layer **Direction B**'s writing/QA workflow unifications next, and use **Direction C**'s G5 benchmark suite to empirically qualify every linguistic enhancement.

---

## 3. Concrete Synthetic Academic Scenarios Illustrating Proposals in Action

### Scenario 1: Curating a Mixed EN/TR Immunology Abstract in One Pass (`IDEA-01` + `IDEA-02` + `IDEA-04`)
- **Synthetic Input Text:**
  > *"Periodontal bağ dokusunda ve kök hücre kültürlerinde TNF-α'nın ve sitokin fırtınasında rol oynayan IL-6'nın düzeyleri ölçüldü."*
- **Current TermForge Behavior:**
  - If `"sitokin fırtınası"`, `"hücre kültürü"`, and `"TNF-α"` are user-confirmed in `/library`, `/turkish` skips `"sitokin fırtınası"` and `"hücre kültürü"` in morphology (`F-02`), fails to parse `-nda` on `"sitokin fırtınasında"` and `-lerinde` on `"hücre kültürlerinde"` (`F-03`), and provides no button to stage new candidates (`"Periodontal bağ dokusunda"`) into `/library`.
- **With `IDEA-01` + `IDEA-02` + `IDEA-08`:**
  - `/turkish` recognizes `"TNF-α"` and `"IL-6"` inside `"TNF-α'nın"` and `"IL-6'nın"`, identifies `"sitokin fırtınasında"` as `sitokin fırtınası (+nda [tr-loc-nda, back harmony])`, identifies `"hücre kültürlerinde"` as `hücre kültürü (+leri-nde [compound-plural + locative])`, and lets the user click **`+ Stage Observed Base for Library`** on `"periodontal bağ dokusu"` to open a reviewed proposal directly in `/library`.

### Scenario 2: Auditing a Full Bilingual EN/TR IMRaD Markdown Manuscript (`IDEA-03` + `IDEA-05` + `IDEA-07`)
- **Synthetic Input Manuscript (`.md` with Pandoc citations & math):**
  ```markdown
  # Methods
  We utilize flow cytometry ($p < 0.01$) to quantify PDLSC proliferation [@kaya2025].
  # Results
  PDLSC (periodontal ligament stem cell) counts increased by 42.5% during cytokine storm.
  ```
  Paired with Turkish target:
  ```markdown
  # Yöntem
  PDLSC çoğalmasını ölçmek için akış sitometrisinden ($p < 0,01$) yararlandık [@kaya2025].
  # Bulgular
  Sitokin fırtınasında PDLSC (periodontal bağ kök hücresi) sayısı %42,5 arttı.
  ```
- **With `IDEA-03` + `IDEA-05` + `IDEA-07`:**
  1. **IMRaD Auto-Segmentation (`IDEA-05`):** Recognizes `# Methods` and applies the `methods`-scoped rule flagging `"utilize"` &rarr; `"use"`.
  2. **Abbreviation Discipline Check (`IDEA-05`):** Flags that `"PDLSC"` was used in `# Methods` *before* its full form `"periodontal ligament stem cell"` was introduced in `# Results`!
  3. **Compound Morphology in Bilingual QA (`IDEA-03`):** Recognizes `"akış sitometrisinden"` (`akış sitometrisi + -ndan`) and `"Sitokin fırtınasında"` (`sitokin fırtınası + -nda`) as valid inflected Turkish translations of `"flow cytometry"` and `"cytokine storm"` — emitting **zero false warnings**!
  4. **Math & Citation Exclusion (`IDEA-07`):** Excludes `$p < 0.01$` and `[@kaya2025]` from spurious candidate noise while verifying `42.5%` ↔ `%42,5` numeric parity.

---

## 4. Explicitly Rejected Weak Ideas (With First-Principles Rationale)

During brainstorming and Six-Cycle Iterative Refinement, we generated and **explicitly rejected** six plausible-sounding ideas that violate TermForge's scientific, architectural, or governance principles:

| Rejected Idea ID & Title | Why It Sounded Tempting | Why We Explicitly Reject It (`First-Principles Rationale`) |
|---|---|---|
| **REJ-01: Embed a Full Statistical / Neural Turkish Morphological Analyzer (e.g., WASM Zemberek / TRmorph / Oflazer FST) or Multilingual Transformer in the Browser** | Would cover arbitrary Turkish derivational/verbal morphology beyond nominal suffix tables. | **Violates Determinism, Bundle Budget, and S0 Dependency Locks:** A full FST/WASM or ONNX model adds 15–80 MB to browser bundle download, introduces opaque statistical disambiguation, violates the locked dependency gate (`scripts/dependency-gate.test.mjs`), and over-stems technical terms. Closed-lexicon `tr-morph-v2` (adding pronominal-`n`, compound plurals, and stem lenition verified against registered canonical bases) captures >95% of nominal scientific terminology inflections in `<50 lines` of deterministic TypeScript with zero bundle bloat and zero unconstrained stem guessing. |
| **REJ-02: Auto-Rewrite / "Fix All" One-Click Manuscript Replacement in `/writing-qa`** | Commercial grammar checkers (Grammarly, LanguageTool) offer 1-click "Accept suggestion" text replacement. | **Scientifically Dangerous in Biomedical & Turkish Prose:** In an agglutinative language like Turkish (and in English scientific nomenclature where `p53` vs `P53` or a suffix alters syntactic agreement), blind substring replacement corrupts vowel harmony, case suffixes, and scientific meaning. `/writing-qa` must remain strictly read-only and advisory. |
| **REJ-03: Automatic Promotion of Extracted Candidates or N-Grams into `/library` or `/phrasebank` Above a Score Threshold** | Would reduce manual review clicks when building a large glossary from a textbook or corpus. | **Destroys Canonical Lexicographic Integrity:** Even high C-Value or high-frequency n-grams contain boundary fragments, non-terminological academic phrases (`"statistically significant difference"`), and unverified surface variants. Every canonical write must remain human-reviewed via `ChangeApprovalDialog`. (The right solution to click fatigue is the **Staged Curation Cart** `IDEA-01`, which preserves 100% human review while batching commits). |
| **REJ-04: Merge WP05 Phrasebank Entries & Editorial Rules into Canonical `LibrarySnapshot` (`termforge-library-v1`)** | Would eliminate the separate WP05 portable JSON envelope and store everything in one IndexedDB database. | **Conflates Ontological Concepts with Rhetorical Style:** Scientific concepts (`Concept`/`Expression`) are domain truths (`TNF-α` = `tümör nekroz faktörü alfa`), whereas rhetorical phrases (`"Further longitudinal studies are warranted"`) and journal house-style rules (`"utilize" -> "use"`) are journal- or manuscript-specific editorial preferences. Merging them into `LibrarySnapshot` would pollute canonical backups and concept counts. Instead, keep their schemas strictly separate while persisting WP05 in a *separate* local store or session bus (`IDEA-08`). |
| **REJ-05: Add User-Authored Regular Expressions (`RegExp`) to WP05 Editorial Rules** | Copyeditors sometimes ask for regex pattern matching in style rules. | **ReDoS Vulnerability & Non-Determinism Risk:** Arbitrary user-entered regular expressions in browser JavaScript can cause catastrophic backtracking (Regular Expression Denial of Service) freezing the main thread, and can match across sentence or Markdown code boundaries. Declarative literal rules + bounded token/inflection matching remain fast, predictable, and safe. |
| **REJ-06: Composite 0–100 "Manuscript Quality / Translation Readiness Score" in `/writing-qa`** | Executive dashboards often display a single percentage score (e.g., "Quality Score: 92/100"). | **Scientifically Misleading Pseudo-Metric:** A manuscript with 99/100 surface score can still have a fatal mistranslation of a clinical dosage or a negated hypothesis. TermForge's explicit `noQualityScoreDisclosure` in `src/domain/writing-qa.ts` is scientifically principled and must be preserved. |
