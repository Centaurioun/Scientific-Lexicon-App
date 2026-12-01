# TermForge 2.0 Evolution Block 01 — Synthetic Evaluation & Baseline Comparison

- **Document Role:** Frozen Pre-Change Baseline & Post-Change Synthetic Engineering Comparison (`B1-01` & `B1-10`)
- **Dataset Version:** `block01-syn-challenge-v1` (`src/domain/block01-synthetic-challenge-fixtures.ts`)
- **Dataset SHA-256 Digest:** `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91`
- **Generator / Annotator Provenance:** Project-owned deterministic synthetic fixtures authored for Evolution Block 01 (`2026-12-01T00:00:00.000Z`), zero external or real manuscripts, zero third-party corpora.
- **Partition Policy:** Strict concept-level and document-level disjoint split between `dev` (development/tuning partition) and `eval` (reserved evaluation partition).
- **Governance Gate Status:** `G4 NOT READY` · `G5 NOT ESTABLISHED` · `G6 NOT APPROVED` (Synthetic engineering evaluation only; makes zero G5 scientific or linguistic accuracy claim).

---

## 1. B1-01 Source Verification & Reconciliation Against `TF-RESEARCH-01`

Before any code modifications, every `TF-RESEARCH-01` finding and recommendation (`F-01`–`F-15`, `REC-01`–`REC-16`) was verified against the live codebase at commit `5168bee28919bb88fdaeb80233d60e4c0bf94d2e`:

| Item | Live Codebase Verification | Verified Status & Action in Block 01 |
|---|---|---|
| `REC-12` (Incremental Dexie writes vs. full-table clear/bulkPut) | `src/adapters/storage/dexie-library.ts:267-377` already writes only `created*`, `updated*` (with revision check), and `deleted*` records inside the transaction after `readSnapshotInsideTransaction()`. | **Verified Already Implemented.** `REC-12` rejected as already present; full-table read optimization deferred out of Block 01. |
| C-value $\log_2(n)$ & Token-ID Trie (`src/application/ranking.ts`) | `src/application/ranking.ts:120, 625-651` already uses `const log2n = Math.log2(n)` for multi-word terms ($n \ge 2$), separates unigrams ($n = 1$), and uses an integer-keyed Token-ID Trie with `isStrictTokenSubsequence`. | **Verified Already Correct.** No change to `src/application/ranking.ts`. |
| Shared Markdown parser in Turkish tokenizer (`src/application/turkish-tokenizer.ts`) | `src/application/turkish-tokenizer.ts:1, 105-111` already imports and delegates to `parseMarkdownDocument(text)` from `@/adapters/documents/markdown`. | **Verified Already Shared.** No duplicate parser exists in `turkish-tokenizer.ts`. |
| Exact-span merge in `analyzeText` (`src/application/extraction.ts`) | `src/application/extraction.ts:304-324` indexes `bySpan` by exact `${occ.start}:${occ.end}`. A shorter registered sub-span `[startInner, endInner)` does **not** drop a longer candidate span `[startA, endB)`. | **Verified Exact-Span Only.** Only identical `[start, end)` spans yield to registered occurrences. |
| Scientific boundary on apostrophe (`"p53"` in `"p53'ün"`) | `src/domain/extraction.ts:92-157`: `DISALLOWED_ADJACENT_RE = /^[\p{L}\p{M}\p{N}_+]$/u` does not include `'` (`U+0027` or `U+2019`). Thus `checkScientificBoundary("p53'ün", 0, 3)` returns `{ allowed: true, provisionalHyphen: false }`, and the Aho-Corasick exact matcher matches `"p53"` on `[0, 3)` inside `"p53'ün"` while `turkish-morphology.ts:683` emits `symbol-or-numeric-apostrophe` notice for the whole token `"p53'ün"`. | **Verified & Locked by Regression Test.** Exact symbol match `[0, 3)` is preserved while morphological stripping of `"p53'ün"` remains forbidden. |
| `F-01` / `REC-01`: Protected-span suppression tied to `runTerminologyQaCheck` 1,000-expression cap | `src/application/writing-qa-terminology.ts:68-90, 261-271` computes `protectedSpans` only from `occurrences` of the first 1,000 `selected` expressions. Protected expressions beyond index 1,000 or excluded by `selectedExpressionIds` are unprotected against WP05 editorial `suggestedForm` replacements. | **Confirmed Defect -> Fixed in `B1-02`.** |
| `F-02` / `REC-02`: Single-op extraction proposals & stale-run lockout | `src/features/extraction/ExtractionWorkspace.tsx:495, 556-627` creates 1-op proposals and locks out further proposals (`runIsStale`) after any commit until manual re-analysis. | **Confirmed Defect -> Fixed in `B1-03`.** |
| `F-03` / `REC-03`: Turkish morphology excludes `user-confirmed` protected bases and lacks 3sg possessive compound / softening handling | `src/application/turkish-morphology.ts:489` skips `isExpressionProtected(expr, assertions)` and `TR_MORPH_RULES` (`lines 37-359`) lacks 3sg compound possessive pronominal-`n`, compound plural, and softening classes. | **Confirmed Defect -> Fixed in `B1-05`.** |
| `F-04` / `REC-04`: Arbitrary 1,000-expression slice by UUID splits bilingual concepts | `src/application/writing-qa-terminology.ts:68-90` and `src/application/turkish-morphology.ts:445-480` slice the first 1,000 expressions sorted by expression UUID. | **Confirmed Defect -> Fixed in `B1-04`.** |
| `F-05` / `REC-07`: Paired EN/TR QA lacks opt-in Turkish/English inflection awareness | `src/application/writing-qa-bilingual.ts:405-487` requires exact registered match on target side, flagging inflected Turkish targets as `bilingual-missing-target-term`. | **Confirmed Defect -> Fixed in `B1-07`.** |
| `F-06` / `REC-09`: Turkish `caseSensitive: false` editorial rules disabled & Whole Manuscript (`all`) skips section-scoped rules | `src/application/writing-qa-editorial.ts:190-194, 296-301` skips `ruleScope !== 'all'` when `declaredSection === 'all'` and disables case-insensitive matching when `input.language === 'tr'`. | **Confirmed Defect -> Fixed in `B1-08`.** |
| `F-07` / `REC-10`: `{ kind: 'shared' }` expressions miscounted as `undetermined` / missing EN & TR | `src/application/quality-inspector.ts:268-271` and `src/application/enrichment-tasks.ts:139-140` treat `shared` symbols as missing EN and TR (and increment `undeterminedCount` in `quality-inspector.ts`). | **Confirmed Defect -> Fixed in `B1-04`.** |
| `F-08` / `REC-05`: English inflection & sentence-initial capitalization | `AhoCorasickRegisteredMatcher` is strictly exact; `/extraction` has no advisory inflection/case layer, and `/writing-qa` `advisory-case-mismatch` only runs in consistency mode for length >= 4 pure-ASCII phrases without plural support. | **Confirmed Limitation -> Addressed in `B1-06`.** |
| `F-09` / `REC-14`: Phrasebank n-gram demo uses character substring `other.includes(entry.surface)` | `src/application/phrasebank-discovery.ts:373-375` checks character substring instead of contiguous token subsequence. | **Confirmed Defect -> Fixed in `B1-08`.** |
| `F-10` / `REC-08`: Academic LaTeX math, Pandoc citations, and `\cite`/`\ref` pollute candidate extraction | `src/adapters/documents/markdown.ts` excludes code fences, inline code, and Markdown link destinations, but not `$...$`, `$$...$$`, `[@cite]`, or `\cite{...}`. | **Confirmed Limitation -> Addressed in `B1-09`.** |
| `F-13` / `REC-13`: `hasFormulaLeadingChar` misses leading whitespace before formula trigger or `\n`, and `quality-inspector.ts` uses `localeCompare` | `src/application/quality-inspector.ts:9-13, 238-324` checks only `text[0]` (unlike `csv.ts` `/^[ \t\r\n]*[=+\-@\t\r\n]/`) and sorts with `localeCompare`. | **Confirmed Defect -> Fixed in `B1-04`.** |

---

## 2. Frozen Pre-Change Baseline Metrics (`B1-01`)

Executed via `npx vitest run tests/unit/block01-synthetic-evaluation.test.ts` on unmodified baseline commit `5168bee28919bb88fdaeb80233d60e4c0bf94d2e`:

| Challenge Dimension | `dev` Partition Baseline (Pre-Block 01) | `eval` Partition Baseline (Pre-Block 01) |
|---|---|---|
| **1. Over-Cap Protected Guard (`>1,000` expressions, terminology check disabled)** | `protectedOverlapped: false`, `suggestedFormSuppressed: false`, `observedSuggestedForm: "alveolar osseous scaffold"` (FAILS to protect `user-confirmed` term beyond 1,000 cap) | `protectedOverlapped: false`, `suggestedFormSuppressed: false`, `observedSuggestedForm: "exosomal cargo fraction"` (FAILS to protect `user-confirmed` term beyond 1,000 cap) |
| **2. Turkish Inflected Recall (`tr-morph-v1`)** | `1 / 6` recalled (`["hukukun"]`); misses `periodontal bağın`, `kök hücrelerin`, `sitokin fırtınasında`, `bağışıklık sistemlerinde`, `ilacın` | `0 / 5` recalled (`[]`); misses `diş minesinde`, `kemik iliğinden`, `akış sitometrisinden`, `hücre kültürlerinde`, `kapağın` |
| **3. Turkish Forbidden False Positives** | `0 / 2` false positives (`hukuga`, `p53'ün` rightly excluded) | `1 / 2` false positive (`kapaka` falsely matched as `kapak + -a`) |
| **4. Bilingual Paired QA Inflected Targets Falsely Flagged as Missing** | `2 / 2` inflected target concepts (`dev-c-bagisiklik`, `dev-c-sitokin`) flagged as `bilingual-missing-target-term` | `2 / 2` inflected target concepts (`eval-c-kultur`, `eval-c-akis`) flagged as `bilingual-missing-target-term` |
| **5. Bilingual Paired QA True Missing Target Detection** | `1 / 1` true missing concept (`dev-c-bag`) detected | `1 / 1` true missing concept (`eval-c-mine`) detected |
| **6. Whole-Manuscript (`declaredSection: 'all'`) Section-Scoped Editorial Rules** | `0` `# Methods` rules fired, `0` `# Results` rules fired | `0` `# Methods` rules fired, `0` `# Results` rules fired |
| **7. Turkish Case-Insensitive Editorial Rules (`caseSensitive: false`)** | `0` matches for `"Limitasyon"` against target `"limitasyon"` | `0` matches for `"İstatistiksel"` against target `"istatistiksel"` |
| **8. Academic Markdown Citation/LaTeX Pollution (Default Conservative Mode)** | `4 / 4` citation/LaTeX tokens (`smith2024`, `kaya2025`, `refAlpha`, `mc`) extracted as candidates | `4 / 4` citation/LaTeX tokens (`demir2024`, `yilmaz2025`, `refBeta`, `sum`) extracted as candidates |

---

## 3. Post-Change Block 01 Comparison (`B1-10`)

Executed via `npx vitest run tests/unit/block01-synthetic-evaluation.test.ts` after completing `B1-01` through `B1-09` against the **unmodified frozen synthetic challenge dataset** (`datasetVersion: 'block01-syn-challenge-v1'`, SHA-256 digest `081111d0ecffd939324201fa40435fe1765ae457a1f999617ed3a2e5ecefbe91`, zero gold labels retrofitted).

### 3.1 Partition-by-Partition Pre-Change vs. Post-Change Results (`dev` and `eval`)

| Challenge Dimension | `dev` Pre-Change (`B1-01`) | `dev` Post-Change (`B1-10`) | `eval` Pre-Change (`B1-01`) | `eval` Post-Change (`B1-10`) |
|---|---|---|---|---|
| **1. Over-Cap Protected Guard (`>1,000` exprs, terminology disabled)** | `protectedOverlapped: false`, `suggestedFormSuppressed: false` (`"alveolar osseous scaffold"` emitted) | `protectedOverlapped: true`, `suggestedFormSuppressed: true`, `protectedCoverageStatus: "complete"` (`suggestedForm: null`) | `protectedOverlapped: false`, `suggestedFormSuppressed: false` (`"exosomal cargo fraction"` emitted) | `protectedOverlapped: true`, `suggestedFormSuppressed: true`, `protectedCoverageStatus: "complete"` (`suggestedForm: null`) |
| **2. Turkish Inflected Recall (`tr-morph-v2` vs. baseline `tr-morph-v1`)** | `1 / 6` (`16.7%`) recalled (`["hukukun"]`), `5` FN | `6 / 6` (`100.0%`) recalled (`["bağışıklık sistemlerinde","hukukun","ilacın","kök hücrelerin","periodontal bağın","sitokin fırtınasında"]`), `0` FN | `0 / 5` (`0.0%`) recalled (`[]`), `5` FN | `5 / 5` (`100.0%`) recalled (`["akış sitometrisinden","diş minesinde","hücre kültürlerinde","kapağın","kemik iliğinden"]`), `0` FN |
| **3. Turkish Forbidden False Positives (`tr-morph-v2`)** | `0 / 2` FP (`hukuga`, `p53'ün` excluded/abstained) | `0 / 2` FP (`hukuga` rejected, `p53'ün` abstained via `symbol-or-numeric-apostrophe`) | `1 / 2` FP (`kapaka` falsely matched `kapak + -a`) | `0 / 2` FP (`kapaka` rejected by softening stem constraint, `CD4+'ün` abstained) |
| **4. Legacy `tr-morph-v1` Reproducibility (Explicit Policy Version)** | `1 / 6` recalled | `1 / 6` recalled (identical to baseline) | `0 / 5` recalled | `0 / 5` recalled (identical to baseline) |
| **5. English Advisory Inflection & Case (`en-morph-v1`, opt-in)** | Not available (`0 / 3` exact-only) | `3 / 3` advisory hypotheses (`["Stem cells","cytokine storms","periodontal ligaments"]`), `0` symbol folds | Not available (`0 / 2` exact-only) | `2 / 2` advisory hypotheses (`["Cell cultures","flow cytometries"]`), `0` symbol folds |
| **6. First-Mention Abbreviation Advisory (`B1-07`)** | Not available | `1 / 1` detected (`["PDLSC"]`) | Not available | `1 / 1` detected (`["BMSC"]`) |
| **7. Bilingual Paired QA Inflected Targets Falsely Flagged as Missing** | `2 / 2` false warnings (`dev-c-bagisiklik`, `dev-c-sitokin`) | `0 / 2` false warnings; `2 / 2` surfaced as `bilingual-possible-inflected-target` (advisory `info`, `suggestedForm: null`) | `2 / 2` false warnings (`eval-c-kultur`, `eval-c-akis`) | `0 / 2` false warnings; `2 / 2` surfaced as `bilingual-possible-inflected-target` (advisory `info`, `suggestedForm: null`) |
| **8. Bilingual Paired QA True Missing Target Detection** | `1 / 1` detected (`dev-c-bag`) | `1 / 1` detected (`dev-c-bag`, preserved) | `1 / 1` detected (`eval-c-mine`) | `1 / 1` detected (`eval-c-mine`, preserved) |
| **9. Whole-Manuscript (`declaredSection: 'all'`) Section-Scoped Rules** | `0` Methods, `0` Results | `1` Methods, `1` Results (scoped cleanly to respective IMRaD sections) | `0` Methods, `0` Results | `1` Methods, `1` Results (scoped cleanly to respective IMRaD sections) |
| **10. Turkish Case-Insensitive Editorial Rules (`caseSensitive: false`)** | `0 / 1` (`"Limitasyon"`) | `1 / 1` (`"Limitasyon"` matched against `"limitasyon"`) | `0 / 1` (`"İstatistiksel"`) | `1 / 1` (`"İstatistiksel"` matched against `"istatistiksel"`) |
| **11. Academic Markdown Citation/LaTeX Pollution (`md-academic-v1` opt-in)** | `4 / 4` polluted (`smith2024`, `kaya2025`, `refAlpha`, `mc`) | `0 / 4` polluted (`md-academic-v1`); default `md-conservative-v1` preserved at `4 / 4` | `4 / 4` polluted (`demir2024`, `yilmaz2025`, `refBeta`, `sum`) | `0 / 4` polluted (`md-academic-v1`); default `md-conservative-v1` preserved at `4 / 4` |

### 3.2 Evidence Tier & Abstention Summary

- **Evidence Tier:** All metrics in Section 3.1 are **project-owned synthetic engineering challenge fixtures** (`block01-syn-challenge-v1`, 11 positive Turkish inflected targets + 4 forbidden negative cases + 5 English advisory targets + 2 abbreviation-before-expansion targets + 6 paired bilingual concept assertions + 4 IMRaD section rules + 2 Turkish case-insensitive rules + 8 academic Markdown exclusion targets across disjoint `dev` and `eval` partitions).
- **Explicit Abstentions Preserved:**
  - Apostrophe-attached scientific symbols (`p53'ün`, `CD4+'ün`) emit `symbol-or-numeric-apostrophe` abstention notices rather than morphological suffix stripping, while exact Aho–Corasick matching preserves `[0, 3)` (`p53`) and `[0, 4)` (`CD4+`).
  - Non-softening Turkish stems (`hukuga`, `tıbbın` absent allowlist) and unsoftened vowel-initial suffix attachments on allowlisted softening stems (`*kapaka`) are deterministically rejected.
  - Out-of-scope paired target expressions emit `bilingual-cannot-assess` instead of false `bilingual-missing-target-term`.
  - When protected-term coverage cannot be completed (`status: 'incomplete' | 'unavailable'`), replacement `suggestedForm` fails closed to `null` across all QA findings.
- **No Gate G5 Claim:** Self-authored synthetic fixtures verify deterministic engineering regressions only. They do **not** constitute an independent scientific accuracy benchmark or Gate G5 qualification. Future independent G5 evaluation requires blinded domain-expert annotation with dual-annotator adjudication, document-level stratified bootstrap confidence intervals, and predeclared asymmetric false-positive/false-negative error costs as specified in `docs/evaluation/G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md`.

---

## 4. Local Synthetic 5,000-Expression Diverse Scale Observation (`B1-10`)

Measured locally in Node/Vitest (`tests/unit/block01-synthetic-evaluation.test.ts` — `B1_10_SCALE_OBSERVATION_5K`) against a diverse synthetic library of **5,000 expressions** (`1,974` active `user-confirmed` protected English expressions + Turkish equivalents, over-cap protected target positioned past index 1,000):

| Workload | Library Size | Observed Local Wall Time | Coverage & Safety Verification |
|---|---|---|---|
| **Single-Document Writing QA (`protectedCoverage` independent of 1,000-expr cap + WP05 editorial)** | `5,000` expressions (`1,974` protected) | `535.23 ms` | `protectedCoverage.status === 'complete'`; over-cap editorial `suggestedForm` suppressed (`null`). |
| **Bilingual Paired Writing QA (`tr-morph-v2` + `en-morph-v1` opt-in active)** | `5,000` expressions (`1,974` protected) | `2,307.27 ms` | `incomplete: false`; bounded whole-concept selection (`<= 1,000` scoped expressions) completed cleanly. |

*Note:* These figures are single-environment local synthetic engineering observations in AI Studio's Linux container, **not** universal latency SLAs or production capacity guarantees. Full browser-level production performance specs (`tests/e2e/production-performance.spec.ts`) require native GitHub Actions CI execution after manual owner sync.

