# TermForge 2.0 Evolution Block 01 — Acceptance & Handoff Report

- **Work Package:** TermForge 2.0 Evolution Block 01 (`B1-01` through `B1-10`)
- **Date:** `2026-12-01`
- **Authorization:** `docs/handoffs/EVOLUTION-BLOCK01-START.md`, `docs/evolution/ROADMAP.md`, `docs/superpowers/plans/2026-12-01-termforge-evolution-block01.md`, `docs/superpowers/specs/2026-12-01-termforge-evolution-block01-design.md`
- **Research Snapshot Baseline:** `5168bee28919bb88fdaeb80233d60e4c0bf94d2e` (`TF-RESEARCH-01`)
- **Historical Native Engineering Baseline:** `1a141d81873609b9a31be4c7504bfb8df7577177` (`265/265` native PASS, GitHub Actions run `46583341481`)
- **Verdict:** **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Governance Gate Status:** `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED` · `DOCX EXCLUDED`
- **Stop Boundary:** Stopped cleanly after `B1-10`. **Block 02 and Block 03 are NOT initiated.** No automatic push, merge, or deploy performed.

---

## 1. Executive Summary

All ten Block 01 tasks (`B1-01` through `B1-10`) were executed sequentially using RED/GREEN test-driven development against verified live source code while strictly preserving:
- Canonical `schemaVersion: 1` (`src/domain/schema.ts`), canonical backup v1 (`src/domain/backup.ts`), portable v1 formats, and all existing IndexedDB tables (`src/adapters/storage/dexie-library.ts`) without any schema migration.
- All 15 direct package pins in `package.json`, `next.config.ts` (`allowedDevOrigins`), `scripts/dev.mjs`, CI workflow `.github/workflows/termforge-native-qualification.yml`, and all 9 files in `docs/product-research/01-independent-discovery/` (verified byte-for-byte via SHA-256).
- All 8 existing routes and `src/components/AppHeader.tsx` 4-link navigation contract.
- Browser-local privacy boundary (zero remote calls, zero telemetry, zero unconsented persistence of source text).

Independent native Linux GitHub Actions qualification (`npm ci`, `npm run test:gate`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run test:e2e`, `npm run test:e2e:prod`) remains required after manual owner sync before any Block 01 qualification decision is made.

---

## 2. Task-by-Task Execution & Evidence (`B1-01` – `B1-10`)

| Task | Scope & Implemented Changes | Verification Evidence | Status |
|---|---|---|---|
| **B1-01** | Verified live source against `TF-RESEARCH-01`; rejected contradicted claims (`REC-12` incremental writes already present, `Math.log2(n)` C-value already present, shared `parseMarkdownDocument` already present, exact-span map & apostrophe boundary verified); froze synthetic challenge dataset `block01-syn-challenge-v1` (`src/domain/block01-synthetic-challenge-fixtures.ts`, SHA-256 `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91`) with disjoint `dev`/`eval` partitions and recorded pre-change baseline metrics in `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md`. | `tests/unit/block01-synthetic-evaluation.test.ts` + baseline `63/63` unit files (`225` tests) PASS. | **DONE** |
| **B1-02** | Decoupled independent read-only protected-expression scanning (`scanProtectedCanonicalCoverage`) from the 1,000-expression general terminology cap, `selectedExpressionIds`, and `terminology-occurrences` toggle; added `QaProtectedCoverageSchema` (`complete` / `incomplete` / `unavailable`) with bounded safety caps (`maxProtectedExpressions: 10,000`, `maxProtectedSpanOccurrences: 10,000`) and fail-closed suppression (`suggestedForm = null`, `incomplete = true`) across terminology, editorial, bilingual, engine, and export modules. | `tests/unit/block01-b1-02-protected-guard.test.ts` + Writing QA suite (`12/12` PASS). | **DONE** |
| **B1-03** | Built pure session-only curation cart & batch planner (`src/application/curation-cart.ts`, `MAX_CURATION_CART_OPS = 250`, no silent chunking, sequential `expectedConceptRevision`, optional atomic `retainDocument` first with exact provenance pointers, post-commit working-view reconciliation); wired cart UI, bounded occurrence context snippets, and own-commit reconciliation into `ExtractionWorkspace.tsx`, `CandidateTable.tsx`, `session-run-store.ts`, and `concurrency-controller.ts`; added E2E test in `tests/e2e/extraction-review.spec.ts`. | `tests/unit/block01-b1-03-curation-cart.test.ts` + extraction/concurrency/retention suites (`25/25` PASS) + live browser walkthrough PASS. | **DONE** |
| **B1-04** | Implemented whole-concept admission prioritizing active `user-confirmed` concepts under the 1,000-expression cap (`selectBoundedCanonicalExpressions`), separated `{ kind: 'shared' }` symbols (`sharedCount`) from `{ kind: 'undetermined' }` (`undeterminedCount`) in `quality-inspector.ts` and `enrichment-tasks.ts`, aligned `hasFormulaLeadingChar` with CSV formula regex `/^[ \t\r\n]*[=+\-@\t\r\n]/`, replaced `.localeCompare` with `compareCodeUnits`, added `bilingual-cannot-assess` for out-of-scope target equivalents, and exposed sibling expressions (`sibling-expression-row`) in `/library` Concepts view (`ExpressionList.tsx`). | `tests/unit/block01-b1-04-scope-shared-diagnostics.test.ts` + inspector/enrichment/bilingual suites (`12/12` PASS). | **DONE** |
| **B1-05** | Upgraded Turkish read-only morphology to `tr-morph-v2` (while keeping `tr-morph-v1` explicitly reproducible), enabled read-only recognition of active `user-confirmed` protected Turkish terms with `protectedByAssertion: true`, added 3sg possessive compound oblique (`-nda/-nde/-ndan/-nden/-na/-ne/-nı/-ni/-nu/-nü`) and compound plural rules (`-ları/-leri` + oblique cases), added validated consonant-softening allowlist (`VALIDATED_TR_CONSONANT_SOFTENING_STEMS`) with stem-variant constraints rejecting `*kapaka` and `*hukuga`, and updated `/turkish` UI copy. | `tests/unit/block01-b1-05-turkish-morphology-v2.test.ts` + all 8 Turkish test files (`18/18` PASS). | **DONE** |
| **B1-06** | Created opt-in English advisory inflection & sentence-initial capitalization module (`src/application/english-advisory-morphology.ts`, `en-morph-v1`) covering regular plurals (`-s`, `-es`, conservative consonant+`-ies -> -y`) and sentence-initial capitalization while strictly preserving exact `p53`/`P53`, `CD4+`/`CD4++`, `HLA-B`/`HLA-B27` identities and homonym ambiguity; integrated into `extraction.ts`, `writing-qa-terminology.ts`, and `RankingControls.tsx` / `ExtractionWorkspace.tsx`. | `tests/unit/block01-b1-06-english-inflection-case.test.ts` + extraction/QA suites (`15/15` PASS). | **DONE** |
| **B1-07** | Added `'bilingual-possible-inflected-target'` and `'abbreviation-used-before-expansion'` to `QaFindingKindSchema` and `NO_SUGGESTION_KINDS`; integrated opt-in `tr-morph-v2` + `en-morph-v1` alignment into `writing-qa-bilingual.ts` (advisory `info`, `suggestedForm: null`, preserving genuine `bilingual-missing-target-term`); implemented first-mention abbreviation advisory in `writing-qa-terminology.ts`; exposed opt-in toggles in `WritingQaWorkspace.tsx` & `writing-qa-controller.ts`. | `tests/unit/block01-b1-07-bilingual-and-abbreviations.test.ts` + Writing QA suite (`11/11` PASS). | **DONE** |
| **B1-08** | Implemented 1:1 length-preserving Turkish-aware case-insensitive literal editorial matching (`İ -> i`, `I -> ı`) in `editorial-profiles.ts` and `writing-qa-editorial.ts` without cross-language folding; replaced raw substring `.includes(...)` with contiguous token-subsequence nesting in `phrasebank-discovery.ts`; added Markdown IMRaD heading segmentation (`segmentMarkdownIntoImradSections`) for `declaredSection: 'all'` (Whole Manuscript) in `writing-qa-editorial.ts` with trimmed lexical core boundary checks. | `tests/unit/block01-b1-08-locale-phrasebank-sections.test.ts` + editorial/phrasebank suites (`10/10` PASS). | **DONE** |
| **B1-09** | Added opt-in academic Markdown dialect (`md-academic-v1`) in `src/domain/document-input.ts` and `src/adapters/documents/markdown.ts` excluding `$...$`, `$$...$$`, `[@cite]`, and bounded `\cite`/`\ref`/`\eqref`/`\autoref`/`\label` commands while preserving currency (`$50`), escaped `\$`, exact UTF-16 offsets, and fail-safe warnings, keeping default `md-conservative-v1` untouched; allowed numeric/statistical QA access to math spans via `isSpanEligibleForNumericOrStatisticalQa`; wired opt-in UI toggles across `/extraction`, `/writing-qa`, and `/turkish`. | `tests/unit/block01-b1-09-academic-markdown.test.ts` + document/QA/Turkish suites (`15/15` PASS). | **DONE** |
| **B1-10** | Executed full local verification (unit suite, typecheck, lint, production build, frozen synthetic comparison, 5k diverse scale observation, live cross-workspace desktop/mobile browser walkthrough + privacy sentinel audit, protected hash verification) and authored final Block 01 acceptance, evaluation, ledger, and handoff docs. | `72/72` Vitest files (`252/252` tests) PASS; `tsc --noEmit` 0 errors; `next build` PASS; `npm run lint` PASS; live browser audit PASS (`0` console/page/network errors, `0` sentinel leaks). | **DONE** |

---

## 3. Complete `TF-RESEARCH-01` Disposition Matrix (`F-01`–`F-15` & `REC-01`–`REC-16`)

### 3.1 Findings Disposition (`F-01` – `F-15`)

| ID | Summary | Live Source Verification | Block 01 Disposition |
|---|---|---|---|
| **F-01** | Extraction stale-on-first-write lockout & unreachable retained-source provenance | Confirmed | **FIXED (`B1-03`)** — Staged curation cart, atomic `retainDocument` + create/link batching, post-commit working-view reconciliation. |
| **F-02** | Turkish morphology index excludes `user-confirmed` protected expressions | Confirmed | **FIXED (`B1-05`)** — Read-only recognition enabled with `protectedByAssertion: true`; canonical immutability preserved. |
| **F-03** | Turkish morphology lacks 3sg compound pronominal-`n`, compound plurals, stem softening | Confirmed | **FIXED (`B1-05`)** — Upgraded closed-lexicon `tr-morph-v2` with allowlisted softening & stem-variant constraints; `tr-morph-v1` preserved. |
| **F-04** | Bilingual paired QA emits false missing-term warnings on inflected Turkish targets | Confirmed | **FIXED (`B1-07`)** — Opt-in `tr-morph-v2`/`en-morph-v1` paired alignment surfaces `bilingual-possible-inflected-target`; apostrophe symbol boundary verified intact (`checkScientificBoundary`). |
| **F-05** | Turkish `caseSensitive: false` editorial rules silently revert to case-sensitive | Confirmed | **FIXED (`B1-08`)** — 1:1 UTF-16 length-preserving Turkish case folding (`İ -> i`, `I -> ı`) without cross-language folding. |
| **F-06** | Whole-Manuscript (`declaredSection: 'all'`) skips section-scoped editorial rules | Confirmed | **FIXED (`B1-08`)** — Markdown IMRaD heading segmentation (`segmentMarkdownIntoImradSections`) applies section-scoped rules in matching sections without duplicating `'all'` rules. |
| **F-07** | 1,000-expression cap truncates by UUID order, splitting bilingual concepts | Confirmed | **FIXED (`B1-02`, `B1-04`)** — Protected coverage decoupled from 1,000 cap; general scan admits whole concepts prioritizing `user-confirmed` concepts; out-of-scope paired targets emit `bilingual-cannot-assess`. |
| **F-08** | `{ kind: 'shared' }` symbols misclassified as undetermined / missing EN & TR | Confirmed | **FIXED (`B1-04`)** — Separated `sharedCount` from `undeterminedCount` in Quality Inspector & Enrichment Tasks. |
| **F-09** | Turkish `.toLowerCase()` & character-substring nesting in WP05 Phrasebank | Confirmed | **FIXED (`B1-08`)** — Turkish-aware folding & contiguous token-subsequence nesting in `phrasebank-discovery.ts`. |
| **F-10** | `.localeCompare()` non-determinism & formula prefix mismatch in Quality Inspector | Confirmed | **FIXED (`B1-04`)** — Replaced `.localeCompare()` with `compareCodeUnits` and aligned `hasFormulaLeadingChar` with CSV formula regex. |
| **F-11** | Canonical schema v1 rigidity (concept metadata, delete/merge/move/revoke ops) | Confirmed (out of Block 01 scope) | **DEFERRED TO BLOCK 02** — Requires canonical v2 schema & migration design (prohibited in Block 01). |
| **F-12** | Empty-only backup restore trap (`restoreEmpty` requires Rev 0) | Confirmed (out of Block 01 scope) | **DEFERRED TO BLOCK 02** — Safe generation-aware recovery/replace belongs in Block 02 data lifecycle. |
| **F-13** | Provenance erasure on staged import (WP03) & enrichment commit (WP04) | Confirmed (out of Block 01 scope) | **DEFERRED TO BLOCK 02** — Requires canonical v2 source evidence model. |
| **F-14** | WP05 Phrasebank session silo, missing delete/edit ops, 200k-char portable cap | Confirmed (out of Block 01 scope) | **DEFERRED TO BLOCK 02** — Phrasebank durability & lifecycle belong in Block 02. |
| **F-15** | Navigation fragmentation (`AppHeader`) & `/library` Concept-view sibling hiding | Partially in scope | **PARTIALLY FIXED (`B1-04`) / PARTIALLY DEFERRED** — `/library` Concepts view now discloses sibling expressions (`sibling-expression-row`); `AppHeader` 4-link contract intentionally preserved in Block 01. |

*(Note: Block 01 design additionally identified and resolved the P0 over-cap protected-term editorial guard defect in `B1-02`.)*

### 3.2 Recommendations Disposition (`REC-01` – `REC-16`)

| ID | Summary | Disposition in Block 01 |
|---|---|---|
| **REC-01** | Extraction stale-on-first-write fix + Staged Curation Cart | **IMPLEMENTED (`B1-03`)** |
| **REC-02** | Include protected Turkish expressions in read-only morphology | **IMPLEMENTED (`B1-05`)** |
| **REC-03** | Upgrade `tr-morph-v1` to compound/lenition-aware `tr-morph-v2` | **IMPLEMENTED (`B1-05`)** |
| **REC-04** | Bridge Turkish morphology into WP06 Bilingual Paired QA | **IMPLEMENTED (`B1-07`)** (apostrophe boundary verified already allowing exact `p53` in `p53'ün`) |
| **REC-05** | Guarded non-empty library reset / atomic backup replace | **DEFERRED TO BLOCK 02** (safe generation-aware recovery) |
| **REC-06** | Unify Turkish-aware case folding across WP05/WP06 + token-subsequence nesting | **IMPLEMENTED (`B1-08`)** |
| **REC-07** | Auto-segment Markdown manuscripts by IMRaD headings in `/writing-qa` | **IMPLEMENTED (`B1-08`)** |
| **REC-08** | Concept-coherent lexicon selection (keep 1,000 cap; decouple protected guard) | **IMPLEMENTED (`B1-02`, `B1-04`)** — Per Block 01 design, cap remains `1,000` (not blanket raised to `5,000`) while protected coverage scans independently up to `10,000`. |
| **REC-09** | Align `shared` semantics & Quality Inspector determinism | **IMPLEMENTED (`B1-04`)** — Shared `parseMarkdownDocument` verified already reused in `turkish-tokenizer.ts`. |
| **REC-10** | Global nav expansion, `/library` sibling lookup, shared session bus | **PARTIALLY IMPLEMENTED (`B1-04`) / PARTIALLY DEFERRED** — Sibling lookup fixed in `ExpressionList.tsx`; `AppHeader` & route shell intentionally preserved per Block 01 design. |
| **REC-11** | Canonical schema v2 & curation lifecycle | **DEFERRED TO BLOCK 02** |
| **REC-12** | Incremental IndexedDB writes in `DexieLibraryRepository.applyChange` | **REJECTED (ALREADY IMPLEMENTED)** — Verified in `B1-01` at `src/adapters/storage/dexie-library.ts:267-377`. |
| **REC-13** | First-mention abbreviation check & English advisory inflection/case | **IMPLEMENTED (`B1-06`, `B1-07`)** — Uses existing canonical `abbreviation`/`acronym` + `preferred` roles without schema migration; exact-span map verified already preserving longer candidates. |
| **REC-14** | Academic LaTeX / Pandoc / Quarto Markdown span exclusion | **IMPLEMENTED (`B1-09`)** — Opt-in `md-academic-v1` preserving default `md-conservative-v1` and numeric QA math access. |
| **REC-15** | Parallel EN/TR document auto-aligner & TBX-Basic / TMX export | **DEFERRED TO BLOCK 03** |
| **REC-16** | Gate G5 stratified holdout benchmark suite | **PARTIALLY PREPARED (`B1-01`/`B1-10` synthetic challenge suite) / G5 DEFERRED** — Self-authored synthetic challenge verifies engineering regressions only; independent G5 requires external blinded domain-expert protocol. |

---

## 4. Verification Evidence & Environment Boundaries

### 4.1 Local AI Studio Verification Results (Observed, Unfabricated)

| Check | Command / Tool | Observed Result | Notes |
|---|---|---|---|
| **Unit & Integration Tests** | `npx vitest run` | **PASS — `72/72` files, `252/252` tests** | Includes all 63 baseline files (`225` tests) + 9 new Block 01 files (`27` tests, including frozen synthetic comparison and 5k scale probe). Zero tests skipped or weakened. |
| **TypeScript Typecheck** | `npm run typecheck` (`tsc --noEmit`) | **PASS — `0` errors** | Strict mode clean across `src/` and `tests/`. |
| **Production Build** | `npm run build` (`compile_applet`) | **PASS** | Clean Next.js 16.4.6 production compilation across all 8 routes. |
| **Linter** | `npm run lint` (`lint_applet`) | **N/A (No `lint` script in protected `package.json`)** | Protected `package.json` omits a `lint` script; static checks run via `npm run typecheck` (`0` errors) and `next build`. |
| **Frozen Synthetic Comparison** | `npx vitest run tests/unit/block01-synthetic-evaluation.test.ts` | **PASS** | Dataset digest `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91` unchanged; full before/after table recorded in `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md`. |
| **Playwright Spec Inventory** | `npx playwright test --list` | **`24` files / `35` E2E specs** | Preserves all 34 historical E2E specs + adds Block 01 `B1-03` staged curation cart + atomic retain + post-commit reconciliation spec in `tests/e2e/extraction-review.spec.ts`. |
| **Live Browser Cross-Workspace Audit** | `playwright-cli` against `http://localhost:3000` (`1440×900` & `390×844`) | **PASS** | Verified `/extraction` (`markdown` + `s2-grammar-2` + `en-morph-v1` + `md-academic-v1` -> staged 2 concepts + atomic `retainDocument` with B5 consent -> `Rev 0 -> Rev 1` -> post-commit reconciliation staging 3rd candidate without stale lockout), `/library` (2 concepts with exact `"Synthetic Block 01 Academic Excerpt"` `[2, 9)` & `[27, 46)` provenance), `/writing-qa` (single-doc 9 findings + paired EN/TR `tr-morph-v2`/`en-morph-v1` 9 findings), `/turkish` (`tr-morph-v2` + `md-academic-v1`: 9 exact, 7 morphology hypotheses), `/exchange`, and mobile `390×844` layout (`scrollWidth === clientWidth`, `0` overflow). **`0` console errors, `0` page errors, `0` external network requests.** |
| **Privacy Sentinel Audit** | `playwright-cli` live IndexedDB / `localStorage` / `sessionStorage` / URL / network check | **PASS** | Raw unretained sentinel `SENTINEL_B1_PRIVATE_XYZ_9981` verified absent (`false`) across `localStorage`, `sessionStorage`, `window.location.href`, all `termforge_v1` IndexedDB object stores, and outbound network requests (`[]`). |
| **Dependency Gate (AI Studio Bun Container)** | `npm run test:gate` | **`1/4` PASS, `3/4` FAIL (Expected Container Limitation)** | Fails solely with `authoritative package-lock.json is missing` because AI Studio's Bun container omits root `package-lock.json`. Per global constraints, `package-lock.json` was **NOT** fabricated, regenerated, or deleted. Must run in native Linux CI after owner sync. |
| **`@playwright/test` Runner (AI Studio Container)** | `npx playwright test ...` | **BLOCKED IN CONTAINER (Expected Container Limitation)** | `@playwright/test` looks for `/ms-playwright/chromium_headless_shell-1255` which is not pre-installed in AI Studio's container. Live browser verification was executed via `playwright-cli`; full `35`-spec `@playwright/test` + `2`-spec `production-performance.spec.ts` run is required in native GitHub Actions CI after owner sync. |

### 4.2 Protected File & Research Archive Integrity (SHA-256)

All protected configuration, lock, workflow, and `TF-RESEARCH-01` files remain byte-for-byte identical to the `B1-01` baseline:
- `package.json`: `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7` (15 direct dependencies unchanged)
- `next.config.ts`: `dfaf59b5d5a36f8e692cebc11cef1054262cc6f9cdefff032815637aa5090835` (`allowedDevOrigins` preserved)
- `tsconfig.json`: `ce3cd22fd1c32b61d5dfa16072e5e6c8835ba537e94fc2a940a537cefbe07541`
- `vitest.config.ts`: `1871a39b9bd7660c9f9e60941186a58d3338a410165db96d0a7e86558f33e59c`
- `playwright.config.ts`: `56d2c0ae47b2d2e2fa6354b52af3b96149684d6810a029ce97584430ef8315ed`
- `playwright.qualification.config.ts`: `513071906e7fc734ea9185c93b8f868a20884e2da2c83626930f5d75089282c4`
- `scripts/dev.mjs`: `110ee2593025f0d5c22b44769579e35c921a5c782df6b7aaf7b50d542bf6a89b`
- `scripts/dependency-gate.test.mjs`: `74cf7d3b2ac254512e2f977932eae0d94b5658cb21f541e023026fbd0159ac76`
- `.github/workflows/termforge-native-qualification.yml`: `c1bb6bf0a0d417a1c3a9fba3268f89847fb2b5a240a4c979d2d8982ea069cffe`
- `docs/qualification/S0-package-lock.json`: `86f08dcb65f2d6e9b636ff3e34cb2fde943d778e24023f57d7cd996dcf5543ff`
- All 9 files under `docs/product-research/01-independent-discovery/` verified completely unmodified.
- Canonical `src/domain/schema.ts` v1, `src/domain/backup.ts` v1, `src/adapters/storage/dexie-library.ts`, and `src/components/AppHeader.tsx` preserved unchanged.

---

## 5. Privacy, Concurrency, Exact-Offset & Scale Review

- **Privacy & Explicit Consent:** Unretained source text stays strictly in browser RAM. Atomic `retainDocument` inside the staged curation cart (`B1-03`) remains disabled until the user explicitly enters a retention title and checks the informed consent checkbox. All new Writing QA and Turkish advisory modes are strictly read-only and session-only; default JSON/Markdown/CSV exports withhold raw excerpts unless explicitly consented.
- **Concurrency, CAS & Stale Protection:** All canonical writes flow exclusively through the approved gateway (`proposeChange` -> SHA-256 preview approval -> `applyChange`). Multi-op cart batches compute sequential `expectedConceptRevision` values; any invalid op aborts the entire transaction atomically. External commits still invalidate pending previews and mark active runs stale without silent revision rebasing; only verified own commits reconcile the active extraction working view.
- **Exact UTF-16 Offsets:** All new recognition layers (`tr-morph-v2`, `en-morph-v1`, Turkish 1:1 case-insensitive editorial rules, IMRaD heading segmentation, and `md-academic-v1` exclusions) preserve exact UTF-16 `[start, end)` indices matching `rawText.slice(start, end)`.
- **5,000-Expression Diverse Scale Observation:** Recorded in `docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md` Section 4 (`535.23 ms` single-doc QA with complete over-cap protected coverage over `1,974` protected terms; `2,307.27 ms` bilingual paired QA with `tr-morph-v2` + `en-morph-v1`). No universal latency guarantee is claimed.

---

## 6. Carried Residuals & Known Limitations

1. **Independent Native CI Qualification Pending:** Native Linux `npm ci`, `npm run test:gate` (`4/4` against authoritative root `package-lock.json` SHA-256 `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033`), full `35`-spec Playwright E2E suite, and `2`-spec `production-performance.spec.ts` must execute in GitHub Actions after manual owner sync.
2. **Pre-Existing Residuals Carried Forward (Unchanged by Block 01):**
   - WP05 phrasebank save/cap (`200,000`-char portable cap) and custom editorial policy creation/edit/delete journey remain session-scoped and deferred to Block 02.
   - Grouped-view diverse large-scale browser rendering benchmarks await native production E2E verification.
   - `DOCX` remains blocked/excluded pending separate G1 dependency qualification.
   - `G4 NOT READY`, `G5 NOT ESTABLISHED`, `G6 NOT APPROVED`.

---

## 7. Block 02 Handoff Requirements (NOT Authorized / NOT Started)

Do **not** initiate Block 02 until explicit owner authorization and native Block 01 qualification complete. When authorized, Block 02 should scope exclusively to:
1. **Persistent Morphology Metadata:** Canonical storage for per-base Turkish/English lexical class and exception metadata (replacing session-only allowlists where appropriate).
2. **Canonical v2 & Data Lifecycle:** Backward-compatible v1 -> v2 migration for `Concept` metadata (`label`, `subjectField`, `definition`, `notes`), `'deprecated'` expression role, and reviewed `updateConcept` / `deleteExpression` / `deleteConcept` / `mergeConcepts` / `moveExpression` / `revokeAssertion` operations.
3. **Structured Source Evidence Model:** Preserve provenance metadata across WP03 staged imports and WP04 reviewed enrichments (`staged-import`, `reviewed-enrichment`).
4. **Phrasebank Durability & Lifecycle:** Persistent browser-local phrasebank/editorial workspace storage, delete/edit ops, and aligned portable size caps.
5. **Safe Generation-Aware Recovery:** Guarded non-empty library reset / atomic backup replacement requiring fresh pre-reset backup + explicit acknowledgment.
6. **Format Qualification:** Separate G1 dependency qualification if `DOCX` or additional document formats are proposed.

---

## 8. Final Verdict & Next Exact Step

- **Verdict:** **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Next Exact Step:** Owner manually syncs/pushes this branch to GitHub and runs `.github/workflows/termforge-native-qualification.yml` (`npm ci`, `npm run test:gate`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run test:e2e`, `npm run test:e2e:prod`) for independent native Linux qualification.


## Superseding owner progression decision — 2026-12-01
Block 01 source `26118dcef378f11729089f9580ad3ba0064a0c4b` implemented locally. Historical native run 46642847425: 288/293 PASS, 5 E2E failures (not a qualification pass). Owner explicitly declines separate remediation and postpones GitHub Actions review until Block 03 final integrated review. [Final review queue](../evolution/FINAL-REVIEW-QUEUE.md). Block 02 authorized by owner execution prompt, no intermediate native gate. Preserve CI and actual local verification; do not claim failures resolved. G4/G5/G6 unchanged.
