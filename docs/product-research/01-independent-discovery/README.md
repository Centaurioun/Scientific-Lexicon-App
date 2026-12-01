# TermForge Independent Product, Architecture & Scientific Discovery Package (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Baseline Qualification Reference:** Commit `1a141d8` (WP01–WP07 + Final Integrated Review R1–R10; 265/265 native PASS in `docs/evaluation/FINAL-NATIVE-ENGINEERING-QUALIFICATION.md`)
- **Mode & Boundary:** Strictly read-only, documentation-only independent discovery. Zero application code, test, configuration, dependency, or existing documentation files were modified.
- **Completion Status:** **`DOCUMENTATION-ONLY RESEARCH COMPLETE`**

---

## 1. Executive Synthesis

TermForge has a remarkably strong foundational engineering architecture: a **100% browser-local execution model** with zero external network exfiltration, a **fail-closed transactional IndexedDB change gateway** with Web Crypto SHA-256 digest verification, **race-hardened state controllers** using monotonic epoch/generation tokens, and **strict Unicode/UTF-16 span and case exactness** (`p53` vs `P53`, Turkish `İ/i` vs `I/ı`).

However, conducting a first-principles investigation of all 93 source files in `src/` and 88 test files in `tests/`—intentionally challenging the assumptions behind the 265/265 passing test suite—revealed **15 traceable material findings (`F-01` through `F-15`)**. Because several synthetic unit and E2E tests used domain-level batch shortcuts or fixtures tailored to bare-root nouns and nominative translations, critical workflow and linguistic defects went undetected across the extraction UI, Turkish morphology engine, bilingual Writing QA engine, backup recovery panel, and canonical schema lifecycle.

---

## 2. Top Breakthrough Findings (`CONFIRMED-SOURCE`)

1. **`F-01` (High) — Extraction Stale-on-First-Write Lockout & 100% Unreachable Retained-Source Span Provenance in UI (`src/features/extraction/ExtractionWorkspace.tsx:366, 397, 495, 542-554, 660-704`):**
   - In `/extraction`, every single commit (`Create concept`, `Link form`, or `Retain source locally`) increments `snapshot.libraryRevision` from $R$ to $R + 1$, immediately turning `runIsStale` (`run.libraryRevision !== snapshot.libraryRevision`) to `true` and disabling **all** action buttons across `CandidateTable`.
   - Worse, if a user clicks `Retain source locally` first so their extracted terms get durable span provenance (`provenance.source = { documentId, runId, start, end }`), committing `retainDocument` makes `runIsStale = true` (disabling all `Create concept` / `Link form` buttons). When the user clicks `Analyze locally` to refresh the run as instructed, `handleAnalyze()` executes `setRetainedRunLink(null)` and generates a new `run.id`, destroying the retained source link! As a result, **it is impossible through the UI to ever create a concept or link an expression with a non-null `provenance.source` pointer**, and curating $N$ terms from one abstract requires $N$ full NLP re-analyses (each wiping `rejectedIds`).
2. **`F-02` (High) — Turkish Morphology Skips All User-Confirmed (`Protected`) Canonical Expressions (`src/application/turkish-morphology.ts:489`):**
   - `buildMorphologyIndex` contains `if (isExpressionProtected(expr, assertions)) continue;`. The moment a user confirms (`user-confirmed`) a canonical Turkish term in `/library`, WP07 (`/turkish`) excludes that term from morphological analysis and becomes completely blind to all inflected forms of the user's most trusted Turkish terms!
3. **`F-03` (High) — Turkish Morphology Fails 100% of Pronominal-`n` (*Zamir n'si*) Oblique Case Inflections and Plurals on Turkish Possessive Compound Terms (`src/application/turkish-morphology.ts:37-360`):**
   - Over 70% of multi-word Turkish biomedical/scientific terms are 3rd-person possessive compounds ending in `-(s)ı/i/u/ü` (*sitokin fırtınası*, *bağışıklık sistemi*, *akış sitometrisi*, *hücre kültürü*). In Turkish grammar, these compounds require a pronominal buffer `'n'` before locative (`-nda/-nde`), ablative (`-ndan/-nden`), dative (`-na/-ne`), and accusative (`-nı/-ni/-nu/-nü`) suffixes (*sitokin fırtınasında*, *akış sitometrisinden*, *bağışıklık sistemine*), and place plural `-lar/-ler` before `-ı/-i` (*bağışıklık sistemleri*). `TR_MORPH_RULES` lacks pronominal-`n` rules, compound plurals, and consonant lenition (`p→b, ç→c, t→d, k→ğ`).
4. **`F-04` (Medium) — WP06 Bilingual Paired EN/TR Consistency QA Lacks Turkish Morphological Awareness (`src/application/writing-qa-bilingual.ts:285-299`):**
   - Bilingual QA runs exact-only Aho-Corasick matching on the Turkish target segment and rejects `apostrophe-attached` symbol boundaries (`p53'ün`, `TNF-α'da`), emitting false-positive `bilingual-missing-target-term` warnings whenever a Turkish target sentence grammatically inflects a technical noun or attaches an apostrophe suffix to a symbol.
5. **`F-05` & `F-06` (Medium) — WP06 Turkish `caseSensitive: false` Dead-Code Bug & Whole-Manuscript Section-Scope Trap (`src/application/writing-qa-editorial.ts:190-194, 297-299`):**
   - `writing-qa-editorial.ts:297-299` disables case-insensitive matching whenever `input.language === 'tr'`, breaking built-in rule `syn-rule-tr-pref-05` (`limitasyon`, `caseSensitive: false`) on sentence-initial `"Limitasyon"`.
   - `ruleMatchesSection` returns `false` for all section-scoped rules when `declaredSection === 'all'`, causing `All / Whole Manuscript` mode to silently skip 11 of 14 built-in editorial rules instead of segmenting Markdown by `# Introduction / # Methods / # Results / # Discussion` headings.
6. **`F-07` & `F-08` (Medium) — Random-UUID 1,000-Expression Cutoff Splitting Concept Pairs & Misclassification of `'shared'` Symbols (`p53`, `CD4+`):**
   - Sorting expressions by random UUID string (`compareCodeUnits(a.id, b.id)`) before slicing the top 1,000 in WP06/WP07 splits a concept's English and Turkish expressions across the cutoff (`F-07`). Meanwhile, WP03 Quality Inspector and WP04 Enrichment treat `{ kind: 'shared' }` symbols as missing both EN and TR (`F-08`).
7. **`F-11`, `F-12`, `F-13`, `F-14`, `F-15` (High/Medium) — Curation Lifecycle, Backup Reset Trap, and Workspace Silos:**
   - `Concept` has no human-readable label, domain, or definition (`Concept 3f9a1c02`); `ChangeOp` has no delete, merge, move, or unconfirm operation (`F-11`).
   - `restoreEmpty` requires an empty `Rev 0` database, yet `BackupPanel.tsx` provides no UI action to reset/clear a non-empty database (`F-12`).
   - WP03/WP04 commits erase source provenance (`F-13`); WP05 unmounts and wipes all in-memory phrasebank work on any route navigation (`F-14`); and WP04–WP07 are hidden from `AppHeader.tsx` and `/` (`F-15`).

---

## 3. Most Valuable Opportunities & What to Preserve vs. Avoid

### 3.1 Top High-Leverage Recommendations (`See Document 06`)
- **`REC-01` (Medium Effort):** Fix `/extraction` stale-on-first-write lockout and unreachable retained-source provenance via in-place same-session revision sync + an in-session **Multi-Candidate Staged Curation Cart**.
- **`REC-02` & `REC-03` (Small/Medium Effort):** Include user-confirmed (`protected`) Turkish expressions in `buildMorphologyIndex` and upgrade `tr-morph-v1` to closed-lexicon **`tr-morph-v2`** (adding the 10 pronominal-`n` oblique case rules, pre-indexed compound plural stems `-ları/-leri`, and stem-final consonant softening `p→b, ç→c, t→d, k→ğ`).
- **`REC-04`, `REC-06` & `REC-07` (Small/Medium Effort):** Bridge WP07 morphology and apostrophe-attached symbols (`p53'ün`) into WP06 Bilingual QA; unify Turkish-aware case folding (`turkishSurfaceLowercase`) across WP05/WP06; and auto-segment Markdown manuscripts by IMRaD headings in whole-manuscript QA.
- **`REC-05` & `REC-10` (Small/Medium Effort):** Add a guarded non-empty library reset/replace flow in `BackupPanel.tsx`; surface all 7 workspaces in `AppHeader.tsx` and `/`; hoist WP05/WP06/WP07 state into a shared in-memory session bus; and fix `/library` concept-view search to show all sibling translations.
- **`REC-11`, `REC-13`, `REC-14`, `REC-15`, `REC-16` (Medium/Large Effort):** Add optional `Concept` metadata (`label`, `subjectField`, `definition`), `'deprecated'` expression role, and reviewed `delete / merge / move / revokeAssertion` operations; add First-Mention Abbreviation Discipline checks, LaTeX/Pandoc math & citation span exclusions (`$math$`, `[@cite]`), parallel EN/TR paragraph auto-alignment, TBX-Basic/TMX exports, and the **Gate G5 Stratified Holdout Benchmark Suite**.

### 3.2 What Must Be Preserved vs. Explicitly Rejected (`See Document 05`)
- **Preserve:** 100% browser-local execution (zero network/cloud/telemetry), fail-closed SHA-256 reviewed change gateway, strict case/Unicode/UTF-16 span invariants, and explicit separation of exact matches vs. morphological hypotheses vs. advisory style rules.
- **Avoid / Rejected (`REJ-01` – `REJ-06`):** Do **not** embed heavyweight statistical/neural WASM stemmers (`REJ-01`), do **not** add 1-click "Fix All" auto-rewriting of scientific manuscripts (`REJ-02`), do **not** auto-promote unreviewed extraction candidates into `/library` (`REJ-03`), do **not** merge rhetorical phrasebank rules into canonical `LibrarySnapshot` (`REJ-04`), do **not** allow arbitrary user-authored `RegExp` in editorial rules (`REJ-05`), and do **not** invent a 0–100 composite "manuscript quality score" (`REJ-06`).

---

## 4. Complete Linked Index of Research Deliverables

All 8 documents in this research package are located in `docs/product-research/01-independent-discovery/`:

1. **[`README.md`](./README.md)** — Executive synthesis, breakthrough findings, top opportunities, what to preserve/avoid, and package index.
2. **[`01-current-product-and-codebase-map.md`](./01-current-product-and-codebase-map.md)** — Product purpose, target audiences, jobs-to-be-done, 8-route & WP01–WP07 capability inventory, 100% source & test file coverage matrix (95 source/script files + 88 test files), architecture, and evidence boundaries.
3. **[`02-functional-engineering-and-integrity-findings.md`](./02-functional-engineering-and-integrity-findings.md)** — 15 traceable material findings (`F-01`–`F-15`) with severity, evidence labels, exact file/symbol/line citations, code-path traces, root causes, test-oracle forensics, and remediation alternatives, plus architecture, performance, privacy, and resilience critiques.
4. **[`03-user-journeys-and-ux-research.md`](./03-user-journeys-and-ux-research.md)** — End-to-end user journeys (`J1`–`J6`), click/cognitive friction analysis, comparison of two distinct information architectures (`Option IA-1` Evolutionary vs. `Option IA-2` 4-Hub Studio), before/after workflows, and conceptual Markdown wireframes.
5. **[`04-scientific-language-and-intelligence-research.md`](./04-scientific-language-and-intelligence-research.md)** — ISO 704/1087/16642 terminology analysis, English NLP & C-Value ranking critique, Turkish morphological & orthographic research (pronominal-`n` compounds, compound plurals, consonant softening, apostrophe symbols), academic writing QA enhancements, and a measurable Gate G5 holdout protocol.
6. **[`05-independent-product-ideas-and-alternatives.md`](./05-independent-product-ideas-and-alternatives.md)** — First-principles product proposals (`IDEA-01`–`IDEA-11`), three coherent strategic product directions (`Direction A, B, C`), concrete synthetic academic scenarios, and six explicitly rejected weak ideas (`REJ-01`–`REJ-06`).
7. **[`06-prioritized-recommendation-catalogue-and-roadmap.md`](./06-prioritized-recommendation-catalogue-and-roadmap.md)** — Master prioritized recommendation catalogue (`REC-01`–`REC-16`) with effort justifications, dependencies, risk, concrete verification criteria, and a 3-phase strategic roadmap strictly separated from formal gate authorization.
8. **[`07-six-cycle-refinement-and-final-critical-review.md`](./07-six-cycle-refinement-and-final-critical-review.md)** — Substantive Six-Cycle Iterative Refinement progression (Cycles 1–6), self-critique, cross-recommendation conflict resolution, coverage/limitation accounting, and SHA-256 change-boundary verification.
