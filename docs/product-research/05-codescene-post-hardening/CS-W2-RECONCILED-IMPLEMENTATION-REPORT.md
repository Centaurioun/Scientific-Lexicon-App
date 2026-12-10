# CS-W2 Reconciled Implementation Report (TF-CS-01-R2-W2)

**Date:** 2026-12-09  
**Decision / Dispatch:** `TF-CS-01-R2-W2` — `docs/product-research/05-codescene-post-hardening/CS-W2-RECONCILED-IMPLEMENTATION-DISPATCH.md`  
**Scope Executed:** **W1-E1** (mandatory non-circular entry gate) + **W2 ONLY** (`W2-00`, `W2-A1`, `W2-A2`, `W2-A3`, `W2-B1`, `W2-B2`, `W2-C`, `W2-Q`). W1 production files (`19` files) were preserved byte-for-byte unchanged (`sha256sum` verified `19/19 OK`); W3 and W4 were **not** started.  
**Product Source Identity:** Google AI Studio workspace aligned to pre-dispatch main (`c595ef2db45a6ce93d3b513a090271f0cb999e41`, `7,897` physical baseline lines across `F04`, `F10`, `F12`, `F13`, `F14`, `F01`, `139` W1-baseline unit files / `741` tests before adding `W1-E1` and `W2` characterization cases).

---

## 1. Executive Disposition & Checkpoint Summary

| Checkpoint | Target / File | Disposition | Key Outcome & Evidence |
|---|---|---|---|
| **W1-E1** | `tests/unit/tf-cs-01-w1-characterization.test.ts` (`CS-W1-E1` block: `E1a`, `E1b`) | **COMPLETE (PASS BEFORE W2 EDITS)** | Closed the W1 non-circular oracle evidence gap without any W1 production edits. `E1a` constructs a complete independent 13-op `ChangePayload`, all derived deterministic IDs, provenance `externalRef`, `expectedConceptRevision` progression (`0, 1` per concept), 12 ordered `(text, lang, role)` expression triples, `batchPayloadDigest`, and `planDigest` solely from fixture inputs and domain primitives, then proves discriminating mutation sensitivity (`alternative` role flip and op-order swap break deep equality and digest). `E1b` verifies TR-first primary ordering, EN/TR identical surface separation, same-language duplicate abbreviation omission, blank abbreviation omission, reject/defer/edit/keep-original preservation, and `P53`/`CD4++` protected notation distinction. |
| **W2-00** | `tests/unit/tf-cs-01-w2-characterization.test.ts` + baseline backup | **COMPLETE** | Verified W1 SHA-256 baseline (`19/19 OK`), backed up unmodified W2 baselines, established fixed `GREEN-before` characterization tests across all 6 W2 targets (`FC1`–`FC5a`, `9/9` PASS before edits), and ran baseline suites. |
| **W2-A1 (F04)** | `src/application/discover-ai-review.ts` → `discover-ai-review/{contracts,scope,lexicon-context,coverage,grounding}.ts` | **COMPLETE** | Decomposed `1,934`-line facade into a `677`-line facade plus 5 acyclic internal modules (`2,235` total lines). Preserved exact `32/32` public exports and `8/8` protected functions (`computeDiscoverPacketSerializedContentDigest`, `buildDiscoverAiReviewPacket`, `buildDiscoverAiReviewPacketPlan`, `isDiscoverAiPacketPlanFresh`, `buildLocalHeuristicAiReviewResponse`, `runCompleteLocalRuleReview`, `mergeEvaluatedDiscoverAiReviews`, `buildProviderReviewPrompt`) byte-for-byte identical. Kept Discover grounding strictly separate from Staging and left `hybrid-retrieval.ts` untouched. |
| **W2-A2 (F12)** | `src/application/staging-reconciliation.ts` → `staging-reconciliation/{contracts,canonical-index,field-diffs,matching}.ts` | **COMPLETE** | Decomposed `1,559`-line facade into a `350`-line facade plus 4 acyclic internal modules (`1,825` total lines). Preserved exact `17/17` public exports and `4/4` protected bodies (`projectStagedRowToSharedReviewTarget`, `buildG04Synthetic2000RowWorkload`, `formatCanonicalSummaryLabel`, `formatLanguageUseCompact`) byte-for-byte identical. Preserved conservative vs. advisory match keys, per-field `buildFieldDiffsForConcept` distinction, duplicate/conflict order, and read-only guarantees. |
| **W2-A3 (F10)** | `src/application/staging-ai-review.ts` → `staging-ai-review/{contracts,coverage,evaluations,grounding,scope}.ts` | **COMPLETE** | Decomposed `1,719`-line facade into a `379`-line facade plus 5 acyclic internal modules (`1,904` total lines). Preserved exact `19/19` public exports and both protected functions (`buildStagingAiReviewPacketPlan`, `runLocalDeterministicStagingReview`) byte-for-byte identical. Kept staging grounding separate from Discover grounding and kept `evaluateSingleStagingFieldProposal` / `addFieldProposal` semantics separate from Discover `makeProposal`. |
| **W2-B1 (F13)** | `src/application/writing-qa-bilingual.ts` → `writing-qa-bilingual/{contracts,surface-tokens,turkish-matches,terminology-stages,placeholder-stage,numeric-stage}.ts` | **COMPLETE** | Decomposed `1,322`-line facade into a `200`-line facade plus 6 acyclic internal modules (`1,586` total lines). Preserved exact `3/3` public exports (`BilingualQaInput`, `BilingualQaOutput`, `runBilingualConsistencyQaCheck`), shared `BilingualFindingSink` maxFindings budget & `compareQaFindings` sort, asymmetric source-matched vs. target-extra numeric loops, and separate source/target Turkish morphological handlers. |
| **W2-B2 (F14)** | `src/application/writing-qa-editorial.ts` → `writing-qa-editorial/{contracts,section-scope,rule-evaluation}.ts` | **COMPLETE** | Decomposed `761`-line facade into a `186`-line facade plus 3 acyclic internal modules (`916` total lines). Preserved exact `7/7` public exports and both protected loaders (`loadWp06PolicyFromWorkspace`, `loadWp06PolicyFromPortableBytes`) byte-for-byte identical. Preserved whole-manuscript heading segmentation vs. declared-section override, incomplete `protectedCoverageStatus` replacement suppression, conflict suppression, shared `scanOps` budget across editorial and phrasebank repetition scans, and `maxFindings` ordering. |
| **W2-C (F01)** | `src/adapters/documents/markdown.ts` → `markdown-inline-types.ts`, `markdown-source.ts`, `markdown-inline.ts` | **COMPLETE** | Decomposed `602`-line facade into a `210`-line facade plus 3 acyclic internal modules (`657` total lines). Preserved exact `2/2` public exports (`ParseMarkdownOptions`, `parseMarkdownDocument`) and `parseMarkdownDocument` body byte-for-byte identical (excluding mechanical import relocation). Preserved exact inline branch precedence, pointer advancement without swallowing prose after malformed delimiters, exact UTF-16 ranges, warning strings/order, and `md-conservative-v1` vs. `md-academic-v1` parity. |
| **W2-Q** | Integrated Qualification | **PASS-LOCAL / BLOCKED-E2E-BINARY** | Typecheck (`0` errors), full Vitest unit suite (`140/140` files, `752/752` tests PASS), isolated production build (`npm run build`: **PASS**, `BUILD_EXIT=0`, `17/17` static pages + all API routes), `compile_applet` (**PASS**), W1 file hash lock (`19/19 OK`), W2 export parity (`6/6` facades exact), W2 protected-body parity (`17/17` functions exact), and zero new runtime circular dependencies all PASS. `npm run test:gate` passed `1/4` locally (`3/4` fail solely because `package-lock.json` is unmounted in the AI Studio sandbox). Default Playwright Chromium E2E failed on launch (`chromium_headless_shell-1255` missing in container where only `1247` is installed; no symlink created). Native GitHub CI remains required. |

---

## 2. W1-E1 Independent Expected-Object Oracle Evidence (Non-Circular)

- **Location:** `tests/unit/tf-cs-01-w1-characterization.test.ts` (`describe('CS-W1-E1 Independent Expected-Object Oracle (Non-Circular)', ...)` — tests `E1a` and `E1b`).
- **Source & Baseline Execution Accounting:** Pre-W1 blob `b254f7c9f405d194f7e889274324c495c18d4f8b` (`staging-promotion.ts`) rules supplied in Section 2 of the dispatch were used to specify the independent expected payload, IDs, digests, and sequence. No historical pre-W1 baseline execution was fabricated or run over the active workspace; therefore, the **source-derived independent full expected-object oracle** path was executed cleanly and honestly, and passes `4/4` suites / `42/42` tests (`tf-cs-01-w1-characterization.test.ts`, `tf-ai-01-g05-staging-review-promotion.test.ts`, `tf-research-03-final-corrections.test.ts`, `tf-research-03-independent-review-closure.test.ts`) before any W2 edits.
- **How `E1a` Avoids Circularity:**
  - `expectedOps`, `expectedBatchId`, `expectedBatchPayload`, `expectedBatchPayloadDigest`, and `expectedPlanDigest` are computed solely from `pinnedFixtureExpectations`, `collection.rows` / `collection.sources` inputs (IDs, digests, rowNumbers, rowIds), and unchanged domain primitives (`sha256Utf8Sync`, `canonicalJson`, `createConceptRecord`, `createExpressionRecord`, `createProvenanceRecord`, `createHomonymOverrideDecisionOp`, `computeCanonicalProposalDigestSync`). Neither `deriveExpectedCreateExprSpecs` nor any field of `actualPlan` / `actualBatch` is copied into expected values.
  - Because `createEmptyStagingCollection()` / `mapDelimitedStageToCollectionRows()` generate dynamic fixture IDs per invocation, `expectedBatchId`, `expectedBatchPayloadDigest`, and `expectedPlanDigest` are deterministically computed from those **input** collection/row IDs and independently constructed `expectedOps`, rather than hardcoded to a static pre-W1 constant across dynamic IDs (documented limitation).
  - **Asserted & Passed Parity:**
    - Complete 13-op sequence: `createConcept`, `recordCurationDecision`, `addExpression`, `addExpression`, `createConcept`, `addExpression`, `addExpression`, `createConcept`, `addExpression`, `addExpression`, `createConcept`, `addExpression`, `addExpression`.
    - Exact 12 ordered expression triples: `p53/en/preferred`, `p53 proteini/tr/preferred`, `TP53/en/abbreviation`, `interleukin-6/en/preferred`, `interlökin-6/tr/preferred`, `IL-6/en/abbreviation`, `macrophage polarization/en/preferred`, `makrofaj polarizasyonu/tr/preferred`, `MP/en/abbreviation`, `cytokine storm/en/preferred`, `sitokin fırtınası/tr/preferred`, `CS/en/abbreviation`.
    - Exact secondary revisions: `[0, 1, 0, 1, 0, 1, 0, 1]`.
    - Deep equality (`actualBatch.batchPayload === expectedBatchPayload`, `actualBatch.batchId === expectedBatchId`, `actualBatch.batchPayloadDigest === expectedBatchPayloadDigest`, `actualPlan.planDigest === expectedPlanDigest`).
    - Discriminating sensitivity: altering `op[3].expression.role` (`preferred` -> `alternative`) or swapping `op[2] <-> op[3]` fails both deep equality and `computeCanonicalProposalDigestSync` digest comparison.
- **How `E1b` Covers Adverse & Edge Cases:**
  - TR-first row (`,hücre döngüsü,HD`): emits `hücre döngüsü` (`tr`, `preferred`), `HD` (`tr`, `abbreviation`).
  - EN/TR identical text (`apoptosis`, `apoptosis`): retains both (`en` + `tr`) plus `APOP` (`en`).
  - Duplicate abbreviation identical to primary in same language (`DNA`, `DNA zinciri`, `DNA`): omits duplicate `DNA` abbreviation while retaining `DNA` (`en`) + `DNA zinciri` (`tr`).
  - Blank abbreviation + human decisions (`mitosis` with `keep-original` EN -> `'mitosis'`, `edit` TR -> `'mitoz bölünmesi'`, `reject` abbr -> omitted, `defer` def -> omitted with `originalValues.definition === 'Nuclear division'` preserved).
  - Protected distinct forms (`P53`, `CD4++`): distinct from lowercase/single-plus forms.

---

## 3. Source, Authority, and Dependency-Direction Map (DAG Verification)

Static runtime-import graph analysis across all `src/**/*.ts` / `src/**/*.tsx` files confirmed:
- **Zero runtime circular dependencies** introduced by W2 (all 24 new W2 internal modules and all 6 W2 facades are 100% acyclic, and W1+W2 cross-wave edges are 100% acyclic). Three pre-existing unrelated cycles (`changes.ts <-> duplicate-policy.ts`, `changes.ts <-> changes-knowledge-handlers.ts`, `GlobalSearchProvider.tsx <-> GlobalSearchDialog.tsx`) were left untouched.
- **No child module imports its parent facade at runtime** (type-only imports strictly isolated or pointing to leaf `contracts.ts` / `*types.ts`).

### Verified Internal DAGs per W2 Family

- **F04 — `src/application/discover-ai-review.ts`**
  - `discover-ai-review/contracts.ts` → `[]` *(leaf public & internal contracts)*
  - `discover-ai-review/scope.ts` → `contracts.ts` *(budget/cap/exclusion scope resolution)*
  - `discover-ai-review/lexicon-context.ts` → `contracts.ts` *(inventory preparation & hybrid retrieval execution/summary)*
  - `discover-ai-review/coverage.ts` → `contracts.ts` *(diagnostic coverage summary)*
  - `discover-ai-review/grounding.ts` → `contracts.ts` *(envelope/identity validation, group/missing-term/relation grounding)*
  - `discover-ai-review.ts` (facade) → `contracts.ts`, `scope.ts`, `lexicon-context.ts`, `coverage.ts`, `grounding.ts` *(retains packet builders, digests, freshness, local heuristic/rule review, merge, provider prompt)*
- **F12 — `src/application/staging-reconciliation.ts`**
  - `staging-reconciliation/contracts.ts` → `[]` *(leaf public & internal contracts)*
  - `staging-reconciliation/canonical-index.ts` → `contracts.ts` *(conservative key builders, advisory lower, canonical index builder)*
  - `staging-reconciliation/field-diffs.ts` → `contracts.ts` *(explicit 5-field comparison & diff builders)*
  - `staging-reconciliation/matching.ts` → `contracts.ts`, `canonical-index.ts`, `field-diffs.ts` *(per-row classification & reconciliation phases)*
  - `staging-reconciliation.ts` (facade) → `contracts.ts`, `canonical-index.ts`, `field-diffs.ts`, `matching.ts` *(retains shared-review projection, G04 2000-row workload, formatting helpers)*
- **F10 — `src/application/staging-ai-review.ts`**
  - `staging-ai-review/contracts.ts` → `[]` *(leaf public & internal contracts)*
  - `staging-ai-review/coverage.ts` → `contracts.ts` *(post-reconciliation field partitioning, coverage keys, coverage summary)*
  - `staging-ai-review/scope.ts` → `contracts.ts`, `coverage.ts` *(deterministic target/field scope selection)*
  - `staging-ai-review/grounding.ts` → `contracts.ts` *(staging-specific response envelope/identity/notation/injection grounding)*
  - `staging-ai-review/evaluations.ts` → `contracts.ts`, `coverage.ts` *(staging `addFieldProposal` & evaluation builder)*
  - `staging-ai-review.ts` (facade) → `contracts.ts`, `coverage.ts`, `scope.ts`, `grounding.ts`, `evaluations.ts` *(retains packet plan builder & local deterministic review)*
- **F13 — `src/application/writing-qa-bilingual.ts`**
  - `writing-qa-bilingual/contracts.ts` → `[]` *(leaf types & shared `BilingualFindingSink` cap/incomplete helper)*
  - `writing-qa-bilingual/surface-tokens.ts` → `contracts.ts` *(placeholder & locale-neutral numeric token extraction)*
  - `writing-qa-bilingual/turkish-matches.ts` → `contracts.ts` *(distinct source/target Turkish morphological matchers)*
  - `writing-qa-bilingual/terminology-stages.ts` → `contracts.ts`, `turkish-matches.ts` *(aligned/untranslated terminology QA + cross-segment variant checks)*
  - `writing-qa-bilingual/placeholder-stage.ts` → `contracts.ts`, `surface-tokens.ts` *(placeholder parity stage)*
  - `writing-qa-bilingual/numeric-stage.ts` → `contracts.ts`, `surface-tokens.ts` *(asymmetric source-matched vs. target-extra numeric check stage)*
  - `writing-qa-bilingual.ts` (facade) → all 6 internal modules *(public `runBilingualConsistencyQaCheck` orchestration & `compareQaFindings` sort)*
- **F14 — `src/application/writing-qa-editorial.ts`**
  - `writing-qa-editorial/contracts.ts` → `[]` *(leaf contracts & shared `EditorialScanState` / `scanOps` / finding budget)*
  - `writing-qa-editorial/section-scope.ts` → `contracts.ts` *(IMRaD heading segmentation & rule partitioning)*
  - `writing-qa-editorial/rule-evaluation.ts` → `contracts.ts`, `section-scope.ts` *(literal rule scan, conflict/guard suppression, phrase references & repetition scan)*
  - `writing-qa-editorial.ts` (facade) → `contracts.ts`, `section-scope.ts`, `rule-evaluation.ts` *(retains `loadWp06PolicyFromWorkspace` and `loadWp06PolicyFromPortableBytes` byte-for-byte)*
- **F01 — `src/adapters/documents/markdown.ts`**
  - `markdown-inline-types.ts` → `[]` *(leaf `ParseMarkdownOptions`, `LineSlice`, `InlineScanContext`)*
  - `markdown-source.ts` → `markdown-inline-types.ts` *(line offsets, fence matching, pipe detection, range normalization)*
  - `markdown-inline.ts` → `markdown-inline-types.ts`, `markdown-source.ts` *(exact-precedence inline construct exclusion scanner + HTML warning)*
  - `markdown.ts` (facade) → `markdown-inline-types.ts`, `markdown-source.ts`, `markdown-inline.ts` *(retains `parseMarkdownDocument` block parser verbatim)*

---

## 4. Protected Bodies & Public Export Parity Verification

Every designated protected function body and facade public export surface was verified programmatically against the unmodified baseline backups:

| Family | Export Count Baseline → Post | Missing / Extra Exports | Protected Bodies Verified Byte-for-Byte Identical |
|---|---:|---:|---|
| **F04** | `32` → `32` | `0` / `0` | `8/8`: `computeDiscoverPacketSerializedContentDigest`, `buildDiscoverAiReviewPacket`, `buildDiscoverAiReviewPacketPlan`, `isDiscoverAiPacketPlanFresh`, `buildLocalHeuristicAiReviewResponse`, `runCompleteLocalRuleReview`, `mergeEvaluatedDiscoverAiReviews`, `buildProviderReviewPrompt` |
| **F12** | `17` → `17` | `0` / `0` | `4/4`: `projectStagedRowToSharedReviewTarget`, `buildG04Synthetic2000RowWorkload`, `formatCanonicalSummaryLabel`, `formatLanguageUseCompact` |
| **F10** | `19` → `19` | `0` / `0` | `2/2`: `buildStagingAiReviewPacketPlan`, `runLocalDeterministicStagingReview` |
| **F13** | `3` → `3` | `0` / `0` | Public API signature/contracts & `BilingualQaInput` / `BilingualQaOutput` preserved intact (`runBilingualConsistencyQaCheck` decomposed into ordered stage calls retaining exact abort/budget/sort order) |
| **F14** | `7` → `7` | `0` / `0` | `2/2`: `loadWp06PolicyFromWorkspace`, `loadWp06PolicyFromPortableBytes` |
| **F01** | `2` → `2` | `0` / `0` | `1/1`: `parseMarkdownDocument` (block loop + `validateParsedDocument` intact) |
| **W1 Lock** | — | — | `sha256sum -c`: **19/19 OK** (all 5 W1 facades + 14 W1 sub-modules unchanged) |

---

## 5. Exact Physical Line Counts (`\n` count) & Deduplication vs. Relocation Accounting

| Family | File Path | Baseline Lines | Post-W2 Lines | Family Delta | Classification / Notes & Held Seams |
|---|---|---:|---:|---:|---|
| **F04** | `src/application/discover-ai-review.ts` *(facade)* | 1,934 | 677 | — | Facade holds frozen packet builders, freshness, local execution, merge, prompt builder |
| F04 internal | `src/application/discover-ai-review/contracts.ts` | — | 172 | — | RELOCATED leaf contracts |
| F04 internal | `src/application/discover-ai-review/scope.ts` | — | 137 | — | DECOMPOSED scope/budget/exclusion filtering |
| F04 internal | `src/application/discover-ai-review/lexicon-context.ts` | — | 593 | — | DECOMPOSED inventory & hybrid retrieval stages |
| F04 internal | `src/application/discover-ai-review/coverage.ts` | — | 113 | — | RELOCATED coverage computation |
| F04 internal | `src/application/discover-ai-review/grounding.ts` | — | 543 | — | DECOMPOSED Discover response envelope/group/missing/relation grounding |
| **F04 Subtotal** | **6 files** | **1,934** | **2,235** | **+301** | Kept separate from Staging grounding (`semantic ownership boundary`); `hybrid-retrieval.ts` unchanged |
| **F12** | `src/application/staging-reconciliation.ts` *(facade)* | 1,559 | 350 | — | Facade holds `reconcileStagingCollection` wrapper, protected projection, synthetic 2000-row builder, label formatters |
| F12 internal | `src/application/staging-reconciliation/contracts.ts` | — | 166 | — | RELOCATED leaf contracts & keys |
| F12 internal | `src/application/staging-reconciliation/canonical-index.ts` | — | 193 | — | DECOMPOSED canonical exact/advisory index construction |
| F12 internal | `src/application/staging-reconciliation/field-diffs.ts` | — | 246 | — | DECOMPOSED explicit 5-field diff comparison (`buildFieldDiffsForConcept` intentionally kept explicit per field) |
| F12 internal | `src/application/staging-reconciliation/matching.ts` | — | 870 | — | DECOMPOSED per-row reconciliation phases & duplicate/conflict classification (`HOLD`: left coherent rather than over-splitting interrelated conflict/semantic fallback branches) |
| **F12 Subtotal** | **5 files** | **1,559** | **1,825** | **+266** | Zero hidden writes; exact read-only reconciliation semantics preserved |
| **F10** | `src/application/staging-ai-review.ts` *(facade)* | 1,719 | 379 | — | Facade holds frozen `buildStagingAiReviewPacketPlan` & `runLocalDeterministicStagingReview` |
| F10 internal | `src/application/staging-ai-review/contracts.ts` | — | 85 | — | RELOCATED leaf contracts |
| F10 internal | `src/application/staging-ai-review/coverage.ts` | — | 296 | — | DECOMPOSED field partition & coverage keys/summary |
| F10 internal | `src/application/staging-ai-review/scope.ts` | — | 311 | — | DECOMPOSED staging target/field scope selector |
| F10 internal | `src/application/staging-ai-review/grounding.ts` | — | 309 | — | DECOMPOSED staging grounding (separate from Discover) |
| F10 internal | `src/application/staging-ai-review/evaluations.ts` | — | 524 | — | DECOMPOSED staging field proposal (`addFieldProposal`) & evaluation builder |
| **F10 Subtotal** | **6 files** | **1,719** | **1,904** | **+185** | `addFieldProposal` kept distinct from Discover `makeProposal` (different assessment-only/unrequested/omission rules) |
| **F13** | `src/application/writing-qa-bilingual.ts` *(facade)* | 1,322 | 200 | — | Facade orchestrates ordered QA stages and deterministic `compareQaFindings` sort |
| F13 internal | `src/application/writing-qa-bilingual/contracts.ts` | — | 98 | — | RELOCATED contracts + shared `BilingualFindingSink` cap helper (`pushQaFinding`) |
| F13 internal | `src/application/writing-qa-bilingual/surface-tokens.ts` | — | 141 | — | DECOMPOSED placeholder & numeric token extraction |
| F13 internal | `src/application/writing-qa-bilingual/turkish-matches.ts` | — | 197 | — | DECOMPOSED asymmetric source/target Turkish morphological helpers |
| F13 internal | `src/application/writing-qa-bilingual/terminology-stages.ts` | — | 678 | — | DECOMPOSED segment terminology QA & cross-segment variant consistency (`HOLD`: kept unified with shared finding emission helpers to avoid splitting interleaved protected-notation guards) |
| F13 internal | `src/application/writing-qa-bilingual/placeholder-stage.ts` | — | 103 | — | DECOMPOSED placeholder parity checks |
| F13 internal | `src/application/writing-qa-bilingual/numeric-stage.ts` | — | 169 | — | DECOMPOSED asymmetric source-matched vs. target-extra numeric checks |
| **F13 Subtotal** | **7 files** | **1,322** | **1,586** | **+264** | Asymmetric loops & Turkish source vs. target logic explicitly preserved without cross-merging |
| **F14** | `src/application/writing-qa-editorial.ts` *(facade)* | 761 | 186 | — | Facade holds frozen policy/portable loaders & orchestrates editorial + phrasebank QA |
| F14 internal | `src/application/writing-qa-editorial/contracts.ts` | — | 133 | — | RELOCATED contracts + shared `EditorialScanState` / `scanOps` / cap helper |
| F14 internal | `src/application/writing-qa-editorial/section-scope.ts` | — | 237 | — | DECOMPOSED IMRaD heading scope mapper & rule partitioning |
| F14 internal | `src/application/writing-qa-editorial/rule-evaluation.ts` | — | 360 | — | DECOMPOSED literal rule hits, conflict/incomplete guards, phrase references & repetition |
| **F14 Subtotal** | **4 files** | **761** | **916** | **+155** | Kept separate from bilingual QA |
| **F01** | `src/adapters/documents/markdown.ts` *(facade)* | 602 | 210 | — | Facade retains `parseMarkdownDocument` block parser & validation |
| F01 internal | `src/adapters/documents/markdown-inline-types.ts` | — | 21 | — | RELOCATED scanner types |
| F01 internal | `src/adapters/documents/markdown-source.ts` | — | 81 | — | DECOMPOSED line offset splitter, fence/pipe helpers, range normalizer |
| F01 internal | `src/adapters/documents/markdown-inline.ts` | — | 345 | — | DECOMPOSED inline construct branch scanners with exact precedence |
| **F01 Subtotal** | **4 files** | **602** | **657** | **+55** | Parser algorithm, offsets, warnings, and academic opt-in unchanged |
| **W2 Grand Total** | **6 facades → 30 files** | **7,897** | **9,123** | **+1,226** | Entrypoint facade sizes fell **-74.6%** (`7,897` → `2,002` lines); complexity was **decomposed and relocated** into cohesive, domain-aligned internal modules without speculative cross-owner abstractions or unverified unification. |

---

## 6. Verification & Qualification Execution Log

### Completed Checks (Post-Final W2 Edit)
1. **W1 Immutable Hash Lock (`sha256sum -c`):** **19/19 OK** — zero bytes modified across all W1 production files.
2. **TypeScript Check (`npm run typecheck` -> `tsc --noEmit`):** **PASS (0 errors)**.
3. **Full Vitest Unit Suite (`env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx vitest run tests/unit --testTimeout=15000`):** **PASS (`140/140` files, `752/752` tests, 0 failures)** — includes all `139` pre-W2 unit suites (`741` existing tests + `2` new `W1-E1` oracle tests) plus `tests/unit/tf-cs-01-w2-characterization.test.ts` (`9` tests covering `FC1`, `FC2`, `FC2a`, `FC3`, `FC3a`, `FC4`, `FC4a`, `FC5`, `FC5a`).
   - *Note:* SIWC unset-env workaround used solely during full Vitest run to avoid Cloud Run detection in sandbox container; production SIWC behavior untouched.
4. **Dependency Gate (`npm run test:gate` -> `node --test scripts/dependency-gate.test.mjs`):** **1/4 PASS (`EXIT=1`)** — Subtest 4 (resolved direct dependencies in `node_modules`) PASSED; Subtests 1–3 failed because `package-lock.json` is unmounted in the Google AI Studio sandbox. **Expected limitation; lockfile not regenerated.**
5. **Programmatic Structural & Body Audit:** Export parity `6/6` (`32+17+19+3+7+2 = 80/80` symbols exact), protected body parity `17/17` (`EXACT_MATCH`), runtime DAG `0` cycles in W1/W2.

6. **Isolated Production Build (`npm run build` / `next build` after stopping dev server):** **PASS (`BUILD_EXIT=0`)** — bounded run (`timeout 120s`, `RAYON_NUM_THREADS=1 TOKIO_WORKER_THREADS=1`, `NODE_OPTIONS="--max-old-space-size=1536"`, dev server stopped cleanly first with `2,791 MB` available RAM). Compiled cleanly (`11.8s`), TypeScript finished (`7.2s`), `17/17` static pages + all dynamic API routes built cleanly. Incidental `next-env.d.ts` generation drift recorded (`sha256sum` `0f70629890b72a0a82e91972cc032c04b658b26c265373cb711cf576bfbf8fcc` -> `1862ac4bbbc5192d4bf562161df66ea547ed3e67173100656ab606ae9797db2b`; no deliberate edit).
7. **Applet Build & Lint Tools:** `compile_applet` **PASS** (`Build succeeded - the applet is compiled`). `lint_applet` returned exit code `1` (`Script not found "lint"`, because `package.json` uses `typecheck`, not `lint`).
8. **Supported Chromium E2E Check (`npx playwright test tests/e2e/tf-ai-01-g01-discover-journey.spec.ts --workers=1 --retries=0`):** **BLOCKED AT LAUNCH (`PW_EXIT=1`)** — `Error: browserType.launch: Executable doesn't exist at /ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`. Inspection of `/ms-playwright` shows only `chromium_headless_shell-1247` preinstalled in the Studio sandbox. Per dispatch constraints, no mismatched symlink was created and the remaining 7 E2E specs (`tf-ai-01-g03-integrated-review-and-idb.spec.ts`, `tf-ai-01-g04-staging-collections-idb.spec.ts`, `tf-ai-01-g05-staging-review-promotion-idb.spec.ts`, `tf-research-03-independent-review-closure-idb.spec.ts`, `tf-research-03-q03-ai-panel.spec.ts`, `tf-research-03-m03-m06-ai-panel-parity.spec.ts`, `s6-writing-qa.spec.ts`) remain unexecuted locally and require native GitHub CI (`123+` Chromium E2E) after Owner sync.

---

## 7. Six-Cycle Self-Review & Remaining Limitations

| Cycle | Verification Focus | Result |
|---|---|---|
| **1 — Intent** | Closed `W1-E1` oracle gap and decomposed all 6 W2 facades without adding features or reopening W1. | **PASS** |
| **2 — Architecture** | Preserved independent Discover vs. Staging grounding, conservative vs. advisory matching, asymmetric source/target QA direction, and Markdown parser semantics. Zero new runtime cycles. | **PASS** |
| **3 — Evidence & Reuse** | `W1-E1` uses independent fixture inputs + immutable domain primitives; zero circular test construction; all 9 W2 characterization tests passed `GREEN-before` on unchanged baselines before edits. | **PASS** |
| **4 — Integrity** | Protected packet, plan, policy loader, projection, synthetic workload, and block parser bodies match baseline byte-for-byte. | **PASS** |
| **5 — Efficiency** | No single-pass re-indexing or extra O(N) full scans added in F04, F12, or F14. | **PASS** |
| **6 — Limits / Honest Disclosure** | Missing `package-lock.json` in Studio blocks `test:gate` 1–3; Playwright `chromium_headless_shell-1255` binary missing (`1247` preinstalled) blocks local E2E launch; incidental `next-env.d.ts` build regeneration occurred; native GitHub CI (`npm ci`, `4/4` gate, `2` performance benchmarks, full `123+` Chromium E2E, security audit, lock/source integrity) remains mandatory after Owner sync. | **RECORDED** |

---

## 8. Architect native qualification and source disposition — 2026-12-10

**Exact qualified product:** `14ea2082e805ad56c147c639572c92cb6e4e690a`, tree `c40baf04e5b66bf31b0e2e3339904d1140f0bcb1`. The original Studio report above remains preserved as delivery-time evidence.

### 8.1 Native qualification

[Workflow #150](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48432817833), run 48432817833, attempt 1, job 148763672913, started 2026-12-09 23:41:17 UTC and completed 23:53:28 UTC (2026-12-10 02:53:28 Europe/Istanbul). The workflow and job concluded SUCCESS on the exact product SHA. Checkout and canonical lock verification were logged at 23:41:22–23 UTC.

| Native check | Verified result |
|---|---|
| npm ci / canonical lock | PASS |
| Dependency gates | 4/4 |
| TypeScript / production build | PASS |
| Full unit suite | 140/140 files, 752/752 tests |
| W1 characterization including E1 | 7/7 |
| W2 characterization | 9/9 |
| Production browser performance | 2/2 (8.3 seconds) |
| Full locked Chromium E2E | 123/123 (10.6 minutes) |
| Real IndexedDB/Web Locks independent-review-closure E2E | 5/5 |
| npm vulnerability audit | 0 vulnerabilities |
| Final lock and tracked-source integrity | PASS |

Previously intermittent Lexicon PD substring test (W1-N1) passed in 4.5 seconds; stale/denied-storage Lexicon case passed in 5.1 seconds. The W1-N1 root cause remains unproved. No test relaxation, timeout increase or workaround was required in native qualification. Studio's missing lockfile and missing expected Chromium binary are local environment limitations; native qualification supersedes their pending status for this exact product source.

[Evidence artifact 16348367029](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48432817833/artifacts/16348367029), 25,148,844 bytes, SHA-256 `be0790a62aee6ea2690cd258ee05bbcde766dffbb7d019502fbc08c4e6dcf2db`, expires 2026-12-23 23:53:24 UTC. Artifact identity, digest and size match the published metadata and upload log. Archive contents were not independently downloaded or hashed.

### 8.2 Source review and accounting correction

Compared dispatch commit `25e9226d6b12931b88152d22186230d9c65b29f1` to delivered product. Exactly 35 paths changed: six original production facades, **26** new authorized internal production modules, two unit test files (one additive W1-E1 change, one new W2 characterization file), and this report. The original report's references to 24 internal modules and 30 total W2 files are counting errors: 5 + 4 + 5 + 6 + 3 + 3 = 26; six facades plus 26 internals = 32 production files. All paths are allowed by the reconciled dispatch. No other existing product source, W1 production files, previous regression suites, dependency, lockfile, CI or generated next-env.d.ts change was published.

The six facade public **export name sets** match the pinned baseline exactly (32/17/19/3/7/2 = 80 names). All 17 designated protected function text regions were compared directly at pinned commits and match byte-for-byte: eight Discover functions, four staging reconciliation functions, two staging AI functions, two editorial loaders and the Markdown block parser. Targeted source reading confirmed separate bilingual numeric source/target loops, shared finding-cap ownership, editorial scan state, and scanner branch/warning ownership. This is bounded source evidence, not a universal proof of behavior or exhaustive signature/AST/whole-repository import equivalence. Studio's reported zero new cycles is retained as Studio evidence; the Architect's attempted full 32-file independent import-graph retrieval exceeded the available call limit and did not complete. No independent whole-repository DAG verification is claimed.

Physical W2 source family total: 7,897 → 9,123 (+1,226 lines, +15.52%). Existing facade total: 7,897 → 2,002 (-5,895 lines, -74.65%). These totals agree with the actual production diff and original file ledger. The work is predominantly decomposition and relocation; no verified broad deduction of duplicate logic or score improvement is claimed. The CodeScene comparison remains pending and must account for the complete new module families, not facade size alone.

### 8.3 W1-E1 disposition

The Architect inspected the added E1a/E1b source. E1a contains independently literal expression triples and fixture-specific metadata; complete expected operations, IDs, provenance, expected payload, batch ID and batch/plan digests are constructed from fixture input identities and unchanged domain primitives. It does not copy actual planner output into the expected object or call the shared expression derivation as the oracle. Although actual planner invocation precedes expected-object construction in test order, the expected values are independent of that result. Role mutation and operation-order swap on test-side copies discriminate the expected payload/digest. E1b supplies additional literal TR-first, cross-language same-surface, same-language duplicate, blank, human-selection and protected-form cases. Native W1 characterization 7/7 and full suite 752/752 pass. **W1-E1 ACCEPTED under the source-derived independent expected-object route expressly permitted by the W2 dispatch.** Historical pre-W1 execution/frozen literal digest was not performed; dynamic fixture IDs are accounted for using input-derived digests. Do not claim independent historical execution parity. W1-N1 remains open diagnostic debt if the intermittent test recurs; no refactor or additional W1 synchronization is required.

### 8.4 Gate and next decision

W1-E1 evidence requirement is satisfied. W2 source publication and exact-source native engineering qualification are complete; targeted Architect source review supports retaining the implementation, with the limited scope and uncompleted independent DAG audit explicitly disclosed. No product correction is indicated by the inspected evidence. Complete one meaningful post-W2 CodeScene comparison against job 8818635, then prepare W3's separately bounded controlled-presentation dispatch using the joint research and actual qualified source. Do not re-run the W2 implementation, change every low-scoring file, or authorize W4 by implication. No product/test changes or fresh local test execution by the Architect in this addendum. G1 zero unconsented egress and DOCX/PDF unqualified, G4 real-data NOT READY, G5 scientific NOT ESTABLISHED, G6 release NOT APPROVED, live provider/Owner acceptance and R4 constraints remain separate and unchanged.

This is a documentation-only qualification record, not a claim that its own subsequent documentation commit has already passed CI.

---

## 9. Architect post-W2 CodeScene comparison — 2026-12-10

Reviewed the Owner-opened dashboard, system health, biomarkers, friction and refactoring-target tabs for [job 8819605](https://codescene.io/projects/88667/jobs/8819605/results), Dec 10 03:06 GMT+3, against the previously recorded post-W1 [job 8818635](https://codescene.io/projects/88667/jobs/8818635/results), Dec 10 01:29. Both dashboards use month scope; the current map shows the same full health/coverage range and zero minimum change filter as the prior map. No analyzer settings changed by the Architect.

| Metric | Pre-W1 (8815675) | Post-W1 (8818635) | Post-W2 (8819605) |
|---|---:|---:|---:|
| Rounded average Code Health | 6.2 | 6.4 | 6.5 |
| Hotspot Code Health | 6.9 | 6.9 | 6.9 |
| System-map files | 480 | 495 | 522 |
| Dashboard analyzed LoC | 183378 | 184996 | 187937 |
| Red code (%) | 22.9 | 20.3 | 16.7 |
| Yellow code (%) | 56.6 | 59.3 | 62.4 |
| Green code (%) | 20.4 | 20.4 | 20.9 |
| Recommended targets | 18 | 18 | 6 |
| Impacted files | 52 | 52 | 49 |
| Hotspots / development effort (%) | 1.3 / 10.3 | 1.2 / 10.2 | 1.1 / 10.0 |
| By-commit file coupling entities | 47 | 49 | 49 |

Latest map precise System Code Health = 6.53. The earlier recorded map displayed 6.4 without more precision; compare the rounded dashboard values consistently. W2 red share fell 3.6 percentage points (17.73% relative), cumulative 6.2 points (27.07% relative); recommended targets decreased 12 (66.67%). Analyzed LoC increased 2941 (1.59%) from post-W1. File count +27 is consistent with 26 new internals and one new unit test. These aggregate changes are not proof of exact cost reductions, causal effects or movement of specific lines between health categories. Exact analyzed source SHA and full analyzer settings are not exposed by the opened tabs; complete per-family module scores and the six recommended target identities are not established. No per-file manual navigation is required for proceeding.

The six biomarker files are unchanged in exact score/size/commits: AiReviewPanel 4.036969521509208 / 2351 / 24; ExtractionWorkspace 4.232990468166825 / 2472 / 38; WritingQaWorkspace 5.001974926168563 / 1139 / 17; LibraryWorkspace 5.844700558297816 / 1240 / 28; locale-catalog 9.6882083290695 / 5721 / 36; localization coverage E2E 10 / 339 / 17. Local opportunities unavailable because architectural components are not configured; PR integration pending first analysis. No inferred runtime cycle from coupling counts.

**Disposition:** retain W1/W2, accept W1-E1 and the exact-source native W2 qualification. No score-based rollback or additional W2 structural work. The remaining observed UI hotspots support the already planned W3 controlled presentation scope, not an expansion to all low-scoring files. Retain the M01–M06 AiReviewPanel boundary and hold GlobalSearchProvider's navigation/debounce/async state ownership. W3 dispatch is separately bounded. CodeScene is decision support, not an engineering or release gate. No fresh tests, product changes, full import-graph proof or CodeScene configuration changes were performed by the Architect in this comparison.
