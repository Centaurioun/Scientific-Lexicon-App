# WP07 Turkish & Advanced Features (`U1`–`U9`) — Bounded Acceptance & Verification Report

- **Date:** 2026-12-01
- **Work Package:** WP07 Turkish & Advanced Features (`U1`–`U9`)
- **Accepted Starting Baseline (Preserved):** WP01–WP06 final bounded synthetic qualification PASS (`235/235` native GitHub Actions CI tests at `369c5ac7d013fa9932148d5eb8f75cc42a2eb42e`, run `46539954114`)
- **Verdict:** **IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING**
- **Governance Gates (Unchanged):** `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED` · `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED`
- **Hard Scope Stop:** Stopped strictly after WP07 (`U9`) and before the Final Integrated Review. Zero automatic push, merge, deployment, real data, external network calls, AI/LLM pipelines, or canonical writes from Turkish analysis.

---

## 1. Finite Task Acceptance Matrix (`U1`–`U9`)

| Task | Scope Summary | Implementation Paths | Verification Evidence | Status |
| :--- | :--- | :--- | :--- | :--- |
| **U1** | Strict versioned immutable session Turkish/mixed request, result, exact/morphology/unknown span contracts, UTF-16 & split-surrogate guards (`isSplitSurrogateSpan`), `computeTurkishInputDigest`, `compareTurkishSpans` | `src/domain/turkish-analysis.ts` | `tests/unit/turkish-analysis-domain.test.ts` (2/2 PASS) | PASS |
| **U2** | Bounded Unicode lexical/symbol scanner with exact UTF-16 offsets, Markdown/TXT conservative section & code/URL exclusion reuse, 1:1 `turkishSurfaceLowercase` (`I→ı`, `İ→i`), emoji surrogates, `p53`/`P53`/`CD4+`/`HLA-B27`/Greek, apostrophe classes, `maxTokens` cap | `src/application/turkish-tokenizer.ts` | `tests/unit/turkish-tokenizer.test.ts` (2/2 PASS) | PASS |
| **U3** | Scoped exact registered pass (`AhoCorasickRegisteredMatcher`) + closed `40`-rule nominal inflection table (`TR_MORPH_RULES`, ≤1 plural + ≤1 case suffix) on unprotected `tr` pure lexical bases, strict vowel harmony/voiceless assimilation/buffer verification, preserved ambiguity & exact-overlap flags, no symbol stripping | `src/application/turkish-morphology.ts` | `tests/unit/turkish-morphology.test.ts` (2/2 PASS) | PASS |
| **U4** | Empty-lexicon compatible bounded unknown surface n-gram discovery (`1..5` contiguous tokens within sentence/section bounds, stop-cue filter, nested preservation, descriptive frequency/offset rank) + deduplicated `combineAndRankTurkishSpans` | `src/application/turkish-discovery.ts` | `tests/unit/turkish-discovery.test.ts` (2/2 PASS) | PASS |
| **U5** | Integrated bounded engine (`runTurkishAnalysis`, `compareExactVsMorphologyOnFixture`), `OccurrenceLimitTracker` budget caps (`incomplete: true`), `AbortSignal` cancellation, plus opt-in-only WP06 `turkish-morphology-advisory` hook (`enableTurkishMorphologyAdvisories` defaults `false`) | `src/application/turkish-engine.ts`, `src/domain/writing-qa.ts`, `src/application/writing-qa-engine.ts` | `tests/unit/turkish-engine.test.ts` (2/2 PASS) + all WP06 tests untouched/PASS | PASS |
| **U6** | Turkish-default `/turkish` workspace with in-workspace `TR/EN` toggle, prominent session-only/G4/G5/DOCX warning, read-only IndexedDB load + session demo termbase, exact UTF-16 `<mark>` viewer, `25/page` pagination, layered tabs, secondary `/exchange` link, StrictMode `activate()`/`dispose()` | `src/app/turkish/page.tsx`, `src/features/turkish/turkish-controller.ts`, `src/features/turkish/TurkishWorkspace.tsx`, `src/features/exchange/ExportWorkspace.tsx` | `tests/e2e/s7-turkish-advanced.spec.ts` (2/2 PASS), `1440×900` & `390×844` live Chromium visual checks PASS | PASS |
| **U7** | Advisory JSON/CSV/MD/TXT exporter (`termforge-turkish-analysis-report` v1) failing closed on `incomplete`/stale/unconsented excerpts, omitting unrequested source sentinel, RFC-4180 formula-safe CSV escaping, canonical/WP05 backup incompatibility, `50k`-char/`500`-expr scale drill | `src/application/turkish-export.ts`, `src/features/turkish/turkish-controller.ts` | `tests/unit/turkish-export-privacy.test.ts` (2/2 PASS), `tests/e2e/s7-turkish-advanced.spec.ts` (0 external requests, `Rev 0` untouched) | PASS |
| **U8** | Project-owned synthetic TR/mixed Markdown & termbase oracle (`12` expr / `10` concepts) + consolidated WP01–WP07 `FINAL-INTEGRATED-REVIEW-REGISTER.md` (`FIR-01`..`FIR-11`) | `src/domain/synthetic-turkish-fixtures.ts`, `docs/evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md` | `tests/unit/turkish-oracle.test.ts` (2/2 PASS) | PASS |
| **U9** | Full typecheck, unit suite, production build, local headless Chromium E2E across all `23` spec files (`33` specs), live visual critique, acceptance & ledger docs, temporary artifact cleanup | `docs/evaluation/WP07-ACCEPTANCE.md`, `docs/handoffs/WP07-IMPLEMENTATION-LEDGER.md`, `docs/handoffs/CURRENT-STATE.md`, `docs/README.md` | See Section 2 below | PASS (Local AI Studio); Native CI Pending |

---

## 2. Actual Local Verification Evidence (AI Studio Sandbox)

- **TypeScript (`npm run typecheck`):** PASS (`0` errors, exit code `0`).
- **Vitest Unit Suite (`./node_modules/.bin/vitest run` / `npm run test`):** PASS — **`59/59` test files, `211/211` unit tests PASS** (`+7` WP07 test files / `+14` WP07 unit tests over the `52` files / `197` tests accepted in WP06; zero regressions across WP01–WP06).
- **Production Build (`next build` via `compile_applet`):** PASS (exit code `0`).
- **Playwright Spec Inventory (`./node_modules/.bin/playwright test --list`):** `23` files / `33` E2E specs (`+1` WP07 spec over `22` files / `32` specs in WP06).
- **Local Headless Chromium E2E Verification (pre-installed `/ms-playwright/chromium_headless_shell-1247/...`):**
  - `tests/e2e/s7-turkish-advanced.spec.ts --repeat-each=2` against `http://127.0.0.1:3000`: **2/2 PASS** (`0` console errors, `0` page errors, `0` external HTTP requests, sentinel excluded from default JSON export, session cleared on reload, `Rev 0` untouched).
  - Full E2E run across all `23` files against `:3000`: **29/33 PASS**; the `4` specs that failed on `:3000` (`export-recovery-ui.spec.ts`, `first-slice.spec.ts`, `nlp-browser.spec.ts`, `shell.spec.ts`) hardcode `http://127.0.0.1:3100` assertions. Re-running those exact `4` specs against production `npm run start -- --port 3100`: **4/4 PASS (`19.2s`)** — establishing **33/33 local Playwright E2E spec passes** without altering protected `playwright.config.ts`.
- **Visual & Responsive Inspection (`playwright-cli`):**
  - Inspected `/turkish` initial empty state + active TR results at `1440×900`, localized EN morphology tab at `1440×900`, and responsive layout at `390×844` (`0` console errors, `0` external HTTP requests, zero overflow or clipping).
- **Environment & Dependency Gate Honesty Note (`npm run test:gate`):**
  - AI Studio runs on Bun without an on-disk `package-lock.json`; running `npm run test:gate` locally exits `1` with **`1/4` PASS** (`all direct dependency and toolchain entry points resolve after npm ci` passes; `3/4` fail strictly on `authoritative package-lock.json is missing`). `package.json` still preserves exact `5` runtime + `10` dev = **`15` direct dependencies**, and the authoritative `package-lock.json` on GitHub (`0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033`) is unmodified.
  - Native Linux `npm ci`, `npm run test:gate` (`4/4`), full native unit suite (`211`), production observations (`2`), and all `33` native Playwright E2E specs (`250` total native CI checks) remain **PENDING** manual owner sync to GitHub and `.github/workflows/termforge-native-qualification.yml` execution.

---

## 3. Turkish Rule Inventory (`tr-morph-v1`) & Documented Limitations

- **Closed Nominal Inflection Table (`TR_MORPH_RULES`, `40` deterministic rules across `7` groups):**
  1. **Plural (`2` rules):** `-lar` (back vowel), `-ler` (front vowel).
  2. **Plural + Case / Genitive (`10` rules):** `-ların`, `-lerin`, `-larda`, `-lerde`, `-lardan`, `-lerden`, `-lara`, `-lere`, `-ları`, `-leri`.
  3. **Genitive (`8` rules):** vowel-stem `-nın/-nin/-nun/-nün` and consonant-stem `-ın/-in/-un/-ün` (4-way rounding + backness harmony).
  4. **Locative (`4` rules):** voiced/vowel-stem `-da/-de`, voiceless consonant-stem (`f,s,t,k,ç,ş,h,p`) `-ta/-te`.
  5. **Ablative (`4` rules):** voiced/vowel-stem `-dan/-den`, voiceless consonant-stem `-tan/-ten`.
  6. **Dative (`4` rules):** vowel-stem `-ya/-ye`, consonant-stem `-a/-e`.
  7. **Accusative / 3sg (`8` rules):** vowel-stem `-yı/-yi/-yu/-yü`, consonant-stem `-ı/-i/-u/-ü`.
- **Explicit Exclusions & Hard Boundaries:**
  - **No consonant softening / phonological mutation:** `k→ğ`, `p→b`, `ç→c`, `t→d`, vowel drop, and vowel narrowing are intentionally out of scope (`tr-morph-v1`).
  - **No derivational, verbal, or >2-suffix agglutinative chains:** forms such as `-mış` (`bağmış`), `-yor`, `-lik`, or 3+ stacked suffixes are rejected (`forbiddenMorphologySurfaces` confirmed).
  - **No full morphological analyzer or POS tagger:** NOT equivalent to Zemberek or TRmorph; English Wink POS is never run on Turkish text; homonyms (`yüzler` -> `yüz`) preserve ambiguity rather than guessing a single concept.
  - **No symbol stripping:** scientific identifiers/codes (`p53`, `P53`, `CD4+`, `HLA-B27`, `p53'ün`) are never inflected or stripped; apostrophe-suffixed symbol tokens emit `symbol-or-numeric-apostrophe` unsupported notices cleanly.
  - **Unicode casing fidelity:** `turkishSurfaceLowercase` preserves 1:1 UTF-16 code-unit length (`I→ı`, `İ→i`), verified on `Isıda` (matches `ısı`) vs `İside` (rejected).

---

## 4. Synthetic Parity vs G5 Separation & Scale Measurements

- **Synthetic Oracle Parity (`tests/unit/turkish-oracle.test.ts`):** Passing the `582`-char TR/mixed Markdown fixture and `12`-expression synthetic termbase verifies deterministic engineering parity (exact `9` exact matches, `7` morph hypotheses, `91` bounded unknown candidates, `1` `symbol-or-numeric-apostrophe` notice, `0` code/URL leaks, exact-only vs exact+morphology recall gain with `0` false negatives/positives on expected fixtures). This does **not** establish real-world Turkish linguistic accuracy (`G5 NOT ESTABLISHED`).
- **Hard Caps & Scale Drill (`TURKISH_LIMITS`):** `maxInputUtf16Chars = 200_000`, `maxTokens = 40_000`, `defaultMaxOccurrences = 5_000` (hard ceiling `10_000`), `maxNgramTokens = 5`, `maxMorphSuffixChain = 2`. Under synthetic `50,000`-char / `500`-expression scale testing (`tests/unit/turkish-export-privacy.test.ts`), `runTurkishAnalysis` completes within bounded occurrence caps cleanly under `< 5,000 ms` (`~400 ms` locally).

---

## 5. Locale Coverage, Export/Privacy & Protected Baseline

- **Locale Coverage:** Only `/turkish` defaults to Turkish copy (with an in-workspace `Türkçe (TR)` / `English (EN)` tab toggle) plus the secondary `/exchange` navigation link (`nav-turkish-link`). Legacy routes (`/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`, `/writing-qa`) remain English.
- **Export & Privacy Verification:** Default exports (`termforge-turkish-report` v1 in JSON/CSV/MD/TXT) exclude unrequested raw source text sentences (`GIZLI_*` sentinel verified absent), require explicit synthetic consent for `±48`-char excerpts, fail closed on `incomplete: true` or stale post-edit state, escape RFC-4180 CSV formula triggers (`=`, `+`, `-`, `@`), fail parsing under canonical backup (`parseBackupFileText`) and WP05 portable parsers, make `0` external network calls, and perform `0` IndexedDB/storage/URL mutations (`Rev 0` preserved).
- **Unmodified Protected Files:** `package.json` (`15` direct deps), `package-lock.json` (on GitHub), `src/domain/schema.ts` (v1), `src/domain/backup.ts` (v1), `src/adapters/storage/dexie-library.ts`, `src/components/AppHeader.tsx`, `scripts/dev.mjs`, `next.config.ts`, `playwright.config.ts`, `.github/workflows/termforge-native-qualification.yml`.
- **Open Consolidation & Unresolved Gates:** All WP01–WP07 non-blocking residuals (`FIR-01`..`FIR-11`, including WP06 `5k` production performance outlier) are recorded in `docs/evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md`. `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED` · `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED`.

## Superseding independent native qualification — 2026-12-01
Run 46560599886 at `916dbe7613a47d1e338339dd5475bbd3a849ac36` completed success: 250/250 native, all steps PASS. [WP07 final qualification](WP07-FINAL-QUALIFICATION.md) supersedes pending native status. Final review authorized via owner prompt, no real-data or release approval.
