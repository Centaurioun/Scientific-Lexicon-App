# TermForge 2.0 Evolution Block 01 — Implementation Ledger

- **Work Package:** Evolution Block 01 (`B1-01` through `B1-10`)
- **Authorization:** `docs/handoffs/EVOLUTION-BLOCK01-START.md`, `docs/evolution/ROADMAP.md`, `docs/superpowers/plans/2026-12-01-termforge-evolution-block01.md`, `docs/superpowers/specs/2026-12-01-termforge-evolution-block01-design.md`
- **Baseline Commit:** `5168bee28919bb88fdaeb80233d60e4c0bf94d2e`
- **Canonical Schema Version:** `1` (unchanged)
- **Dependency Lock / Direct Pins:** 15 direct pins unchanged (`package.json` SHA-256 `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7`)

---

## Checkpoint Log

### `B1-01`: Freeze and Verify Research & Evaluation Baseline First
- **Status:** COMPLETED
- **Protected Hashes Verified:**
  - `package.json`: `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7`
  - `next.config.ts`: `dfaf59b5d5a36f8e692cebc11cef1054262cc6f9cdefff032815637aa5090835`
  - `tsconfig.json`: `ce3cd22fd1c32b61d5dfa16072e5e6c8835ba537e94fc2a940a537cefbe07541`
  - `vitest.config.ts`: `1871a39b9bd7660c9f9e60941186a58d3338a410165db96d0a7e86558f33e59c`
  - `playwright.config.ts`: `56d2c0ae47b2d2e2fa6354b52af3b96149684d6810a029ce97584430ef8315ed`
  - `playwright.qualification.config.ts`: `513071906e7fc734ea9185c93b8f868a20884e2da2c83626930f5d75089282c4`
  - `scripts/dev.mjs`: `110ee2593025f0d5c22b44769579e35c921a5c782df6b7aaf7b50d542bf6a89b`
  - `scripts/dependency-gate.test.mjs`: `74cf7d3b2ac254512e2f977932eae0d94b5658cb21f541e023026fbd0159ac76`
  - `.github/workflows/termforge-native-qualification.yml`: `c1bb6bf0a0d417a1c3a9fba3268f89847fb2b5a240a4c979d2d8982ea069cffe`
  - `docs/qualification/S0-package-lock.json`: `86f08dcb65f2d6e9b636ff3e34cb2fde943d778e24023f57d7cd996dcf5543ff`
  - All 8 `TF-RESEARCH-01` documents in `docs/product-research/01-independent-discovery/` verified untouched by SHA-256.
- **Baseline Tests:** 63 unit test files (225 tests) PASS (`npx vitest run`); `npm run typecheck` PASS (0 errors).
- **Source Reconciliation & Frozen Synthetic Dataset:**
  - Verified `REC-12` incremental writes already in `src/adapters/storage/dexie-library.ts:267-377`, `Math.log2(n)` C-value in `src/application/ranking.ts:625-651`, shared `parseMarkdownDocument` in `src/application/turkish-tokenizer.ts:1,105-111`, exact-span map in `src/application/extraction.ts:304-324`, and `checkScientificBoundary` apostrophe behavior in `src/domain/extraction.ts:130-157`.
  - Created frozen synthetic challenge dataset `src/domain/block01-synthetic-challenge-fixtures.ts` (`datasetVersion: 'block01-syn-challenge-v1'`, SHA-256 digest `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91`) with disjoint `dev` and `eval` partitions and recorded unmodified pre-change baseline outputs in `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md`.

### `B1-02`: Protected-Term Guard and Coverage Safety (`P0`)
- **Status:** COMPLETED
- **Summary of Changes:**
  - Separated independent protected-expression scanning (`scanProtectedCanonicalCoverage` in `src/application/writing-qa-terminology.ts`) from general terminology scope (`selectedExpressionIds`, `maxSelectedExpressions: 1,000`, and `terminology-occurrences` check activation).
  - Added dedicated safety bounds (`maxProtectedExpressions: 10,000`, `maxProtectedSpanOccurrences: 10,000`) and `QaProtectedCoverageSchema` (`status: 'complete' | 'incomplete' | 'unavailable'`) to `src/domain/writing-qa.ts`.
  - Enforced fail-closed replacement suppression (`suggestedForm = null`, `incomplete: true`) across `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-editorial.ts`, `src/application/writing-qa-bilingual.ts`, and `src/application/writing-qa-engine.ts` whenever protected coverage is `'incomplete'` or `'unavailable'`, and surfaced `protectedCoverage` in `src/application/writing-qa-export.ts`.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-02-protected-guard.test.ts` and all 7 Writing QA unit test files (`12/12` PASS).

### `B1-03`: Staged Curation Cart and Extraction Lifecycle (`P0`)
- **Status:** COMPLETED
- **Summary of Changes:**
  - Created `src/application/curation-cart.ts` implementing the bounded session-only `CurationCartState` (`MAX_CURATION_CART_OPS = 250`, no silent chunking), sequential `expectedConceptRevision` batch planning when multiple `addExpression` ops target the same concept, optional `retainDocument` first in `ops` with provenance links attached to all staged expressions in the batch, and post-commit working-view reconciliation (`reconcileExtractionRunAfterOwnCommit`, `reconcileCurationCartAfterOwnCommit`).
  - Updated `src/features/extraction/session-run-store.ts`, `src/features/extraction/concurrency-controller.ts`, `src/features/extraction/CandidateTable.tsx`, and `src/features/extraction/ExtractionWorkspace.tsx` to support staging candidates (`Stage concept`, `Stage link`), batch cart review/edit/remove, bounded occurrence context snippets, and automatic post-commit working-view reconciliation on own commit without stale lockout.
  - Added unit coverage in `tests/unit/block01-b1-03-curation-cart.test.ts` (`3/3` PASS) and E2E coverage in `tests/e2e/extraction-review.spec.ts`.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-03-curation-cart.test.ts`, `tests/unit/ui-concurrency.test.ts`, `tests/unit/extraction.test.ts`, `tests/unit/retention.test.ts` (`25/25` PASS), and `npm run typecheck` (0 errors).

### `B1-04`: Scope, Shared Symbols, Glossary, and Diagnostics
- **Status:** COMPLETED
- **Summary of Changes:**
  - Updated `src/application/quality-inspector.ts` to separate `{ kind: 'shared' }` symbols (`sharedCount`) from `{ kind: 'undetermined' }` (`undeterminedCount`), avoid flagging pure shared-symbol concepts as `MISSING_EN_EXPRESSION` or `MISSING_TR_EXPRESSION`, align `hasFormulaLeadingChar` with CSV export formula trigger regex `/^[ \t\r\n]*[=+\-@\t\r\n]/`, and replace all `.localeCompare` calls with `compareCodeUnits`.
  - Updated `src/application/enrichment-tasks.ts` so pure shared-symbol concepts (`p53`) are not flagged as `missing-en` or `missing-tr`.
  - Updated `selectBoundedCanonicalExpressions` in `src/application/writing-qa-terminology.ts` to prioritize concepts with active `user-confirmed` expressions and admit whole concepts together under the 1,000-expression cap.
  - Updated `src/application/writing-qa-bilingual.ts` to emit `bilingual-cannot-assess` (never `bilingual-missing-target-term`) when a concept's target-language expression was excluded from active scan scope.
  - Updated `src/features/library/ExpressionList.tsx` (`Concepts` view) to display unselected sibling expressions (`data-testid="sibling-expression-row"`) when filtering so concept-level bilingual/synonym context remains visible.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-04-scope-shared-diagnostics.test.ts`, `tests/unit/quality-inspector.test.ts`, `tests/unit/enrichment-tasks.test.ts`, `tests/unit/writing-qa-bilingual.test.ts`, and `tests/unit/writing-qa-terminology.test.ts` (`12/12` PASS).

### `B1-05`: Turkish Read-Only Morphology v2 (`tr-morph-v2`)
- **Status:** COMPLETED
- **Summary of Changes:**
  - Upgraded `src/domain/turkish-analysis.ts`, `src/application/turkish-morphology.ts`, `src/application/turkish-discovery.ts`, `src/application/turkish-engine.ts`, and `src/features/turkish/TurkishWorkspace.tsx` to `tr-morph-v2` while preserving full `tr-morph-v1` reproducibility when `morphologyPolicyVersion: 'tr-morph-v1'` is requested.
  - Enabled read-only morphology recognition for active `user-confirmed` protected Turkish expressions with `protectedByAssertion: true` on `TurkishMorphologyHypothesis` and `TurkishCombinedSpanItem` (never writing or altering protected records).
  - Added 3sg possessive compound oblique cases with pronominal-`n` (`-nda/-nde`, `-ndan/-nden`, `-na/-ne`, `-nı/-ni/-nu/-nü`) and 3sg possessive compound plural rules (`-ları/-leri`, `-larında/-lerinde`, `-larından/-lerinden`, `-larına/-lerine`, `-larının/-lerinin`, `-larını/-lerini`).
  - Added `VALIDATED_TR_CONSONANT_SOFTENING_STEMS` allowlist (`ilaç -> ilacın`, `kemik -> kemiğin`, `kapak -> kapağın`, `kemik iliği -> kemik iliğinden`) and enforced stem-variant constraints so unsoftened vowel-initial suffix false positives (`*kapaka`) and non-softening stems (`*hukuga`, `*tıbbın`) are rejected.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-05-turkish-morphology-v2.test.ts` and all 8 Turkish unit test files (`18/18` PASS).

### `B1-06`: English Advisory Inflection and Case Recognition
- **Status:** COMPLETED
- **Summary of Changes:**
  - Created `src/application/english-advisory-morphology.ts` (`en-morph-v1`) implementing opt-in regular English plural (`-s`, `-es`, conservative `-ies -> -y` after consonant) and sentence-initial capitalization recognition against registered canonical English bases while preserving exact `p53`/`P53`, `CD4+`/`CD4++`, `HLA-B`/`HLA-B27` identities and homonym ambiguity.
  - Integrated `enableEnglishAdvisoryMorphology?: boolean` (default `false`) into `src/application/extraction.ts` (`possible-new-form` or `ambiguous`), `src/domain/writing-qa.ts` (`english-morphology-advisory`), `src/application/writing-qa-terminology.ts`, and `src/features/extraction/ExtractionWorkspace.tsx` (`RankingControls.tsx`).
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-06-english-inflection-case.test.ts`, `tests/unit/extraction.test.ts`, and `tests/unit/writing-qa-terminology.test.ts` (`15/15` PASS).

### `B1-07`: Bilingual QA Integration and First-Mention Abbreviation
- **Status:** COMPLETED
- **Summary of Changes:**
  - Added `'bilingual-possible-inflected-target'` and `'abbreviation-used-before-expansion'` to `QaFindingKindSchema` and `NO_SUGGESTION_KINDS` in `src/domain/writing-qa.ts`.
  - Updated `src/application/writing-qa-bilingual.ts` to support opt-in `enableTurkishMorphologyAdvisories` (`tr-morph-v2` + Turkish sentence-initial case matching) and `enableEnglishAdvisoryMorphology` (`en-morph-v1`), emitting `bilingual-possible-inflected-target` (severity `'info'`, `advisoryOnly: true`, `suggestedForm: null`, with exact `sourceSpan` and `targetSpan`) when a source concept aligns with an inflected target equivalent while still flagging genuine missing target terms as `bilingual-missing-target-term`.
  - Updated `src/application/writing-qa-terminology.ts` to emit `abbreviation-used-before-expansion` when an unambiguous registered `abbreviation` or `acronym` appears at an earlier UTF-16 offset than the first occurrence of its unambiguous `preferred` full form in the same document.
  - Wired opt-in Turkish and English advisory morphology toggles through `src/application/writing-qa-engine.ts`, `src/features/writing-qa/writing-qa-controller.ts`, and `src/features/writing-qa/WritingQaWorkspace.tsx`.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-07-bilingual-and-abbreviations.test.ts` and all 7 Writing QA unit test files (`11/11` PASS).

### `B1-08`: Locale, Phrasebank Nesting, and Section-Aware Editorial QA
- **Status:** COMPLETED
- **Summary of Changes:**
  - Updated `src/application/editorial-profiles.ts` and `src/application/writing-qa-editorial.ts` to apply Turkish-aware case-insensitive literal matching (`İ -> i`, `I -> ı`) with exact 1:1 UTF-16 offset preservation and conflict detection without cross-colliding `I` and `i` across Turkish and English rules.
  - Updated `src/application/phrasebank-discovery.ts` (`extractBoundedLocalNgramCandidates`) to compute `nestedInsideLonger` using contiguous token subsequence matching rather than raw character substring `.includes(...)`.
  - Updated `src/application/writing-qa-editorial.ts` (`segmentMarkdownIntoImradSections` and `runEditorialAndPhraseQaCheck`) so `declaredSection: 'all'` (Whole Manuscript) Markdown analyses segment headings into IMRaD section ranges (`abstract`, `introduction`, `methods`, `results`, `discussion`, `conclusion`) and apply section-scoped editorial rules inside their matching section ranges without emitting duplicate `'all'`-scoped rule findings.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-08-locale-phrasebank-sections.test.ts`, `tests/unit/editorial-profiles.test.ts`, `tests/unit/phrasebank-discovery.test.ts`, and `tests/unit/writing-qa-editorial.test.ts` (`10/10` PASS).

### `B1-09`: Academic Markup Dialect and Bounded Usability
- **Status:** COMPLETED
- **Summary of Changes:**
  - Added `ACADEMIC_MARKDOWN_PARSER_VERSION` (`'md-academic-v1'`), academic `ExcludedRangeReason` values (`'math-inline'`, `'math-block'`, `'academic-citation'`, `'latex-command'`), and `isSpanEligibleForNumericOrStatisticalQa` to `src/domain/document-input.ts`.
  - Updated `src/adapters/documents/markdown.ts` (`parseMarkdownDocument`) to support opt-in `enableAcademicMarkupExclusion` (`md-academic-v1`) excluding inline math `$...$`, display math `$$...$$`, Pandoc citations `[@key]`, and bounded LaTeX commands (`\cite{...}`, `\ref{...}`, `\eqref{...}`, `\autoref{...}`, `\label{...}`) while preserving currency (`$50`, `$75`), escaped `\$`, exact UTF-16 offsets, and fail-safe warnings on unclosed/nested delimiters, leaving default `md-conservative-v1` untouched.
  - Updated `src/application/writing-qa-bilingual.ts` (`extractNumericTokens`) to use `isSpanEligibleForNumericOrStatisticalQa` so numeric/statistical QA checks retain access to inline/display math spans (`$p < 0.05$`) while excluding citations and LaTeX references.
  - Wired opt-in `enableAcademicMarkupExclusion` toggles through `src/application/document-input.ts`, `src/application/turkish-tokenizer.ts`, `src/application/turkish-engine.ts`, `src/application/writing-qa-terminology.ts`, `src/application/writing-qa-engine.ts`, `src/features/extraction/RankingControls.tsx`, `src/features/extraction/ExtractionWorkspace.tsx`, `src/features/writing-qa/writing-qa-controller.ts`, `src/features/writing-qa/WritingQaWorkspace.tsx`, `src/features/turkish/turkish-controller.ts`, and `src/features/turkish/TurkishWorkspace.tsx` while preserving all 8 existing routes and `AppHeader.tsx`.
- **Verification:** RED -> GREEN verified via `tests/unit/block01-b1-09-academic-markdown.test.ts`, `tests/unit/document-input.test.ts`, `tests/unit/writing-qa-bilingual.test.ts`, `tests/unit/writing-qa-engine.test.ts`, and `tests/unit/turkish-engine.test.ts` (`15/15` PASS).

### `B1-10`: Integrated Local Verification and Handoff
- **Status:** COMPLETED — **VERDICT: `IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Final Local Verification:**
  - `npx vitest run`: **`72/72` test files (`252/252` tests) PASS** (all `63` historical files / `225` tests preserved + `9` new Block 01 test files / `27` tests).
  - `npm run typecheck`: **PASS (`0` errors)**.
  - `npm run build` (`compile_applet`): **PASS** (protected `package.json` defines no `lint` script).
  - Frozen synthetic comparison (`block01-syn-challenge-v1`, SHA-256 `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91`) & 5,000-expression diverse scale observation (`535.23 ms` single-doc QA with complete over-cap protected guard; `2,307.27 ms` paired bilingual QA with `tr-morph-v2` + `en-morph-v1`) appended to `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md` (Sections 3–4) without altering Sections 1–2.
  - Playwright spec inventory: `24` files / `35` E2E specs (`npx playwright test --list`); `@playwright/test` Chromium binary not pre-installed in AI Studio container (deferred to native GitHub Actions CI after owner sync).
  - Live browser cross-workspace audit via `playwright-cli` (`1440×900` & `390×844`): verified `/extraction` (academic Markdown + `en-morph-v1` + staged cart + atomic `retainDocument` with B5 consent + post-commit reconciliation without stale lockout), `/library` (2 concepts with exact retained provenance spans), `/writing-qa` (single-doc & paired EN/TR with `tr-morph-v2`/`en-morph-v1`/`md-academic-v1`), `/turkish` (`tr-morph-v2` + `md-academic-v1`), `/exchange`, mobile `390×844` layout (`0` horizontal overflow), and raw privacy sentinel isolation (`0` leaks across `localStorage`, `sessionStorage`, `URL`, `termforge_v1` IndexedDB, and network). **`0` console errors, `0` page errors, `0` external network requests.**
  - `npm run test:gate` in AI Studio Bun container: `1/4` PASS / `3/4` FAIL solely because AI Studio Bun omits root `package-lock.json` (not fabricated/regenerated; native `npm ci` + `test:gate` required in GitHub Actions CI).
- **Protected Hashes Re-Verified:** All 10 protected config/lock/CI files and all 9 `TF-RESEARCH-01` archive files match `B1-01` SHA-256 digests byte-for-byte.
- **Deliverables Completed:** `docs/evaluation/BLOCK01-ACCEPTANCE.md`, `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md`, `docs/handoffs/BLOCK01-IMPLEMENTATION-LEDGER.md`, `docs/handoffs/CURRENT-STATE.md`, and `docs/README.md`.
- **Stop Gate:** Stopped cleanly after `B1-10`. Block 02/03 NOT started. `G4 NOT READY`; `G5 NOT ESTABLISHED`; `G6 NOT APPROVED`; `DOCX EXCLUDED`.

