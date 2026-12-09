# TermForge Independent CodeScene Refactoring & Architecture Research Report

- **Package ID:** `TF-CS-01-INDEPENDENT-RESEARCH`
- **Assignment Reference:** `docs/product-research/05-codescene-post-hardening/CS-INDEPENDENT-REFACTORING-RESEARCH-ASSIGNMENT.md`
- **Qualified Product Baseline:** `c4596377257f7ee20bae2d302445a5619e1f941b` (`Run verification gates #138` green: `138/138` unit files, `736/736` unit tests, `123/123` Chromium E2E tests, `4/4` gate tests, `2/2` performance tests)
- **Measured CodeScene Baseline:** `aad6b6a39e3e02720b141651977bada038de66d4` (CodeScene delta job `8815675` at 20:48 vs pre-pilot job `8811443` at 17:15 on `aece0d7ed90f06ac94c287868675de56ee156ff3`)
- **Pre-Assignment Main Reference:** `7dd0ddd8d8c62447fd5cf39a6d03e791d40f4a10`
- **Deliverable Scope:** Independent source-grounded research only (`0` product, test, dependency, configuration, or lockfile edits)
- **Date:** 2026-12-09

---

## 1. Executive Assessment

### 1.1 Overall Maintainability Diagnosis of the 37-File Scope
Direct inspection of all 37 assigned files (`F01`–`F37`, totaling **67,385 physical lines** of TypeScript/TSX) reveals a sharp structural bifurcation across the codebase:

1. **High Essential Domain Rigor Coupled with Accidental Co-Location:** TermForge enforces unusually strict, worthwhile domain invariants—single-writer canonical mutations (`termforge-lexicon-v2`), fail-closed SHA-256 plan/payload digests, per-field provenance attribution (`human-entered` vs `ai-assisted-reviewed` vs `session-source`), independent store boundaries (`termforge-staging-v1`, `termforge-review-inbox-v1`, `phrasebank_workspaces`), Turkish-aware lexical/morphological handling (`tr-TR`), and RAM-only ephemeral embedding lifecycles. That essential complexity is **not** technical debt. However, across the top 10 hotspots (`F11`, `F19`, `F03`, `F22`, `F09`, `F28`, `F20`, `F32`, `F04`, `F02`), four distinct layers of responsibility are repeatedly co-located inside single files and single mega-functions:
   - schema/allowlist shape validation and fail-closed digest verification,
   - pure domain state-machine transitions and field-diff/proposal construction,
   - cross-store reconciliation and crash-recovery/manifest matching, and
   - persistence transactions (`Dexie` vs `InMemory`) or React state/DOM orchestration.
2. **Why the `CS-A1a` Pilot Lowered `staging-promotion.ts` File Health (`1.55 -> 1.11`):**
   - `CS-A1a` successfully decomposed `verifyAndDeriveCanonicalStagingBatchAttribution` (`F11:3428–3467`) from an `882`-line (`cc=230`) monolith into a `40`-line (`cc=2`) orchestrator, eliminating its function-level bumpy-road and deep-nesting smells.
   - However, keeping all **18 extracted helpers (`F11:2241–3418`, 1,178 physical lines)** inside `src/application/staging-promotion.ts` expanded the file from `4,259` to `4,600` CodeScene analyzed LoC (`4,974` physical lines), introduced `~374` lines of parameter-object pass-through boilerplate (`VerificationLoopStateParams`, `VerifyCreateConceptRowParams`, `VerifyModifyConceptGroupParams`), and left 7 extracted helpers with `cc >= 20` (`verifyModifyConceptGroup` `cc=48`, `verifyOpAgainstExpectedSpec` `cc=40`, `verifyUpdateExpressionField` `cc=31`, `verifyCreateConceptRow` `cc=29`, `verifyCreatedStagedRowAgainstImmutableSnapshot` `cc=25`, `verifyHistoricalOpEvidence` `cc=24`, `verifyCreatedStagedRowAgainstTrustedPayload` `cc=21`) sitting inside the same file as `buildStagingPromotionPlan` (`863` lines, `cc=95`), `verifyStagingPromotionPlanApproval` (`231` lines, `cc=57`), and `executeStagingPromotionPlan` (`1,016` lines).
   - **Core Architectural Lesson:** In CodeScene's file-level biomarker model, **same-file helper extraction inside a 3,000–5,000 LoC file degrades or flatlines file health** because it increases total file lines and function count without reducing the file's aggregate responsibility surface or eliminating parallel validation branches. Genuine file health recovery requires **(a) deduplicating parallel validation/projection trees** and **(b) extracting cohesive internal sub-modules with narrow interfaces** while keeping the existing file as the public facade.

### 1.2 Highest-Leverage Findings
1. **Verbatim Intra-File Logic Duplication in `F11` (`staging-promotion.ts`):**
   - `buildStagingPromotionPlan` (`F11:960–1034`) duplicates `deriveExpectedCreateExprSpecs` (`F11:2118–2203`) verbatim (`75` lines of `rowDefaultLang`, bilingual/synonym/abbreviation candidate list assembly, and `(langKey, normText)` deduplication). Calling `deriveExpectedCreateExprSpecs(row)` inside `buildStagingPromotionPlan` eliminates 70+ lines of branching inside an `863`-line (`cc=95`) function and guarantees planner-vs-verifier parity by construction.
   - `buildPendingManifestSpec` (`F11:4307–4348`) and post-commit receipt construction in `commitAuthorizedProposalUnderLock` (`F11:4775–4803`) duplicate the `rowIdByOpId` extraction + `buildExpectedCanonicalOpSpecs` + `expectedOps` mapping loop.
   - `verifyCreatedStagedRowAgainstTrustedPayload` (`F11:2837–2931`, `cc=21`) and `verifyCreatedStagedRowAgainstImmutableSnapshot` (`F11:2933–3035`, `cc=25`) duplicate primary expression checks, subject-field checks, definition checks, and `secAddByExprId` indexing; they differ only in how the secondary expression list is sourced (`payload` ops vs `snapshot` expressions).
2. **Parallel Field-Proposal State Machines Across `F09` (`shared-terminology-review.ts`) and `F10` (`staging-ai-review.ts`):**
   - `buildDefaultFieldProposalsForDiscoverGroup` (`F09:366–861`) embeds a `287`-line inner closure (`makeProposal` at `F09:444–731`) that evaluates 6 field kinds (`en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`, `concept-link`).
   - `buildSharedReviewEvaluationsFromStagingReview` (`F10:1062–1520`) implements a parallel `458`-line field-proposal builder for the same 5 core field kinds using the same `verifyProtectedScientificNotation`, `detectPromptInjectionAttempt`, and `assessment-only` / `fill-missing` / `omitted-by-provider` / `abstained` / `conflict-flagged` status transitions, diverging only on staging-specific `omittedCompatibleFields` and row-baseline fields.
3. **Dual Store Drift in `F02` (`review-inbox-store.ts`) and Inline Allowlist Monolith in `F03` (`staging-collections-store.ts`):**
   - In `F02`, `InMemoryReviewInboxStore` (`F02:821–1189`) and `DexieReviewInboxStore` (`F02:1191–1776`) duplicate the entire 140-line `writeReceiptsAndProposals` and `commitEvaluationStatusUpdate` validation/quota/reconciliation pipeline and have already drifted in error message strings (`F02:1029` vs `F02:1532`).
   - In `F03`, `validateAndBuildAllowlistedCollection` (`F03:1014–1647`, `634` lines, `cc=162`) defines two identical inline closures (`validateIdList` at `F03:1247` and `validateManifestIdList` at `F03:1420`) and inlines 460 lines of `expectedOps`, `promotionReceipts`, and `pendingPromotionManifest` schema validation.
4. **Verbatim JSON/SSE Envelope Duplication in `F36` (`siwc-runtime.ts`):**
   - Inside `invokeSiwcJson` (`F36:610–1088`, `479` lines, `cc=106`), the `contentType.includes('application/json')` branch (`F36:788–864`) and the `contentType === ''` JSON fallback branch (`F36:899–974`) duplicate `75` lines of JSON envelope parsing (`JSON.parse`, `isRecord`, `body.status !== 'completed'` error extraction, `extractJsonEnvelopeOutputText`) verbatim, and the SSE completion check (`F36:756–787` vs `F36:882–898`) is also duplicated verbatim.
5. **Mirror-Image Bidirectional Checks in `F13` (`writing-qa-bilingual.ts`):**
   - `runBilingualConsistencyQaCheck` (`F13:332–1322`, `991` lines, `cc=164`) duplicates Turkish morphology + case-insensitive lexical analysis for `targetLanguage === 'tr'` (`F13:564–615`) and `sourceLanguage === 'tr'` (`F13:617–654`), duplicates placeholder multiset diffing for source-vs-target (`F13:1008–1040`) and target-vs-source (`F13:1042–1075`), and duplicates numeric token multiset diffing for source-vs-target (`F13:1098–1177`) and target-vs-source (`F13:1179–1213`).
6. **Three AI Review Panels (`F20`, `F22`, `F28`) and Four Local Semantic Query Lifecycles (`F24`, `F27`, `F31`, `F34`):**
   - `F20` (`StagingPromotionAndAiPanel.tsx:298–360`) and `F28` (`SavedLexiconAiReviewPanel.tsx:406–465`) contain line-for-line identical `providerCapability` `useMemo` blocks (`60` lines each) and near-identical consent-context key builders (`F20:612–673`, `F22:1063–1142`, `F28:659–720`), while their grounding and persistence targets are **intentionally distinct** (`F22` -> RAM Review Inbox `discover-run`; `F28` -> opt-in durable `termforge-review-inbox-v1` `saved-lexicon`; `F20` -> RAM-only `ramEvaluationsByScopedKey`).
   - `F24` (`DiscoverInspector.tsx:140–253`), `F27` (`LibraryWorkspace.tsx:405–525`), `F31` (`PhrasebankWorkspace.tsx:444–615`), and `F34` (`ContextualLlmAdvisoryPanel.tsx:268–438`) each implement an explicit user-triggered `AbortController` + `requestIdRef` + `liveIdentityRef` + freshness-checked `embedFocusedQuery` lifecycle (~115 lines each).

### 1.3 Key Challenges to Existing Roadmap Assumptions
1. **Challenge 1 — Same-file extraction is counterproductive on `F11`, `F03`, `F09`, and `F02`:** The `CS-A1a` pilot proved empirically that decomposing a mega-function into 18 helpers *inside the same file* drops CodeScene file health (`1.55 -> 1.11`). Any wave on `F11` (`staging-promotion.ts`), `F03` (`staging-collections-store.ts`), `F09` (`shared-terminology-review.ts`), or `F02` (`review-inbox-store.ts`) that keeps extracted helpers in the same file will fail to improve file health. Cohesive internal sibling modules (re-exported or called by the existing public facade) are required.
2. **Challenge 2 — The paused `CS-W1` dispatch (`CS-W1-CANONICAL-PLANNING-AND-VALIDATION-DISPATCH.md`) is both under-scoped on `F11` structural boundaries and over-coupled across two different domains:** `CS-W1` bundles `planSharedReviewCanonicalApplication` (`F09`) and `buildStagingPromotionPlan` + `verifyStagingPromotionPlanApproval` (`F11`) into one mixed commit wave while restricting all changes to in-file helper extraction. A cleaner, higher-leverage sequence separates **`F11` Staging Promotion internal modularization + planner/verifier deduplication** from **`F09`/`F10` Shared Terminology Review planning & field-proposal unification**.
3. **Challenge 3 — Three of the 37 files (`F33`, `F37`, `F05`) and one high-health UI component (`F23`) should NOT be refactored at all:**
   - `F33` (`src/features/ui-locale/locale-catalog.ts`, `5,731` physical lines, CodeScene score `9` / biomarker `9.69`) is a pure flat `EN`/`TR` dictionary with `cc=1`. Splitting it would create artificial import churn with zero maintainability gain.
   - `F37` (`tests/e2e/tf-ou01-localization-coverage.spec.ts`, `354` lines, score `10.0`), `F23` (`src/features/extraction/CandidateTable.tsx`, `966` lines, score `7`), and `F05` (`src/application/extraction.ts`, `456` lines, score `5`) are healthy, cohesive modules that belong in an explicit `NO-CHANGE` register.

---

## 2. Evidence and Method

### 2.1 Inspection Method & Line-Count Discipline
- Every one of the 37 target files (`F01`–`F37`) was directly inspected in the workspace at commit `c4596377257f7ee20bae2d302445a5619e1f941b` / `7dd0ddd8d8c62447fd5cf39a6d03e791d40f4a10`.
- Physical line counts were measured consistently via `wc -l` / exact line-indexed file reads (`total lines` in the table below), and are reported **separately** from CodeScene's analyzed LoC (which excludes blank lines and comments) and historical CodeScene health scores from jobs `8811443` and `8815675`.
- Cross-file import/export edges, call sites, and state-ownership boundaries were traced directly from TypeScript imports and function calls across `src/domain`, `src/application`, `src/adapters`, `src/features`, `src/server`, and `tests`.

### 2.2 Superpowers Skills & Six-Cycle Iterative Refinement Application
- **Skill Check & Availability Disclosure:** The workspace system skills (`ultra-mode`, `frontend-design`, `computer-use`, `planning-mode`, `securecoder-persona`, etc.) were checked at turn start. External standalone `superpowers:*` CLI plugins are not installed as separate tools in this container; therefore, the substantive engineering disciplines required by `docs/decisions/ENGINEERING-DECISION-WORKFLOW.md` (root-cause diagnosis, assumption challenging, alternative comparison, essential-vs-accidental complexity separation, blast-radius analysis, and explicit no-change boundaries) and the **Six-Cycle Iterative Refinement** loop were executed directly against the 37 source files and documented in Section 7.
- **Prior Exposure Disclosure (Section 2.3 Compliance):** In accordance with Section 2.3 of `CS-INDEPENDENT-REFACTORING-RESEARCH-ASSIGNMENT.md`, this agent was exposed earlier in the session to `ANALYSIS-AND-REFINEMENT-ROADMAP.md`, `X-RAY-EVIDENCE.md`, `CS-A1A-STAGING-ATTRIBUTION-REFACTORING-DISPATCH.md` (which this agent executed), and `CS-W1-CANONICAL-PLANNING-AND-VALIDATION-DISPATCH.md` (read before seeing the pause notice in the assignment). Consequently, independence is best-effort rather than blind; every finding in this report was independently verified against current source lines, and several previous roadmap assumptions (including in-file helper extraction and the `CS-W1` pairing) are explicitly challenged and revised based on direct source evidence.

### 2.3 Constraints & Limitations
- No product code, unit tests, E2E tests, configuration files, or dependencies were modified during this research task.
- CodeScene's proprietary biomarker scoring engine is external to the workspace; post-refactoring score projections are grounded in the empirical `CS-A1a` delta (`8811443 -> 8815675`) and direct cyclomatic/nesting/LoC measurements of the current AST.

---

## 3. File Coverage Matrix (`F01`–`F37`)

All **37 of 37** target files (`100%`) have status `INSPECTED`.

| ID | File Path | Status | Historical CodeScene Score (`8811443` -> `8815675`) | CodeScene Analyzed LoC | Current Physical Lines | Primary Responsibilities & Key Top-Level Symbols (with 1-indexed line numbers) | Essential vs Accidental Complexity & Recommendation |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- | :--- |
| `F01` | `src/adapters/documents/markdown.ts` | `INSPECTED` | `3` | `532` | `602` | Conservative & academic Markdown parser (`md-conservative-v1` / `md-academic-v1`) preserving exact 1:1 UTF-16 character offsets. Key symbols: `scanInlineExclusions@112–416` (`305` lines), `parseMarkdownDocument@422–602` (`181` lines). | **Essential:** 1:1 UTF-16 offset preservation across code spans, links, autolinks, inline/display math, Pandoc citations, and LaTeX commands. **Accidental:** 7 inline scanner branches inside `scanInlineExclusions` (`@133–413`). **Rec:** `STUDIO-RF-011` (Wave 4 low-risk scanner helper extraction). |
| `F02` | `src/adapters/storage/review-inbox-store.ts` | `INSPECTED` | `1` | `1,656` | `1,790` | Browser-local `termforge-review-inbox-v1` persistence adapter. Key symbols: `validateAndBuildPersistedSavedEvaluation@275–529` (`255` lines, `cc=88`), `buildAllowlistedReceipt@531–619`, `isReceiptValid@673–745`, `isPendingRowValid@747–819`, `InMemoryReviewInboxStore@821–1189` (`369` lines), `DexieReviewInboxStore@1191–1776` (`586` lines). | **Essential:** Strict field allowlisting (`ALLOWED_RECEIPT_KEYS`, `ALLOWED_PROPOSAL_KEYS`), quota bounds (`500` receipts, `200` proposals), generation isolation. **Accidental:** `InMemoryReviewInboxStore` and `DexieReviewInboxStore` duplicate `140+` lines of validation/quota/reconciliation logic (`@962–1104` vs `@1438–1622`) with drifted error strings, plus parallel `build*` vs `is*Valid` validators. **Rec:** `STUDIO-RF-004` (Wave 2). |
| `F03` | `src/adapters/storage/staging-collections-store.ts` | `INSPECTED` | `1` | `3,241` | `3,429` | Browser-local `termforge-staging-v1` persistence & portable recovery bundle validator. Key symbols: `validateDecisionAllowlist@397`, `validateAndBuildAllowlistedRow@627`, `validateSourceReceiptAllowlist@782`, `validateAndBuildAllowlistedCollection@1014–1647` (`634` lines, `cc=162`), `verifyCollectionIntegrityAsync@1649–1752`, `parseAndValidateStagingRecoveryBundle@1764–1954`, `DexieStagingCollectionsStore@1956–2955`, `InMemoryStagingCollectionsStore@2957–3422`. | **Essential:** Fail-closed allowlist & SHA-256 integrity checks across v1/v2/v3 staging rows, promotion receipts, and recovery manifests. **Accidental:** `634`-line `validateAndBuildAllowlistedCollection` with duplicated `validateIdList@1247` / `validateManifestIdList@1420` closures and duplicated transaction prechecks between `Dexie` and `InMemory` stores. **Rec:** `STUDIO-RF-003` (Wave 2). |
| `F04` | `src/application/discover-ai-review.ts` | `INSPECTED` | `3` | `1,691` | `1,934` | Discover batch AI review scoping, bounded lexicon context retrieval, packet planning, local fallback, and response grounding. Key symbols: `resolveDiscoverAiReviewScope@220–319`, `retrieveRelevantLexiconContextForGroupsWithSummary@488–820` (`333` lines), `buildDiscoverAiReviewPacket@845–966`, `buildDiscoverAiReviewPacketPlan@977–1110`, `validateAndGroundDiscoverAiReviewResponse@1486–1899` (`414` lines, `cc=126`). | **Essential:** Exact group/occurrence/concept grounding, prompt-injection & protected scientific notation checks, bounded packet sizing. **Accidental:** `414`-line `validateAndGroundDiscoverAiReviewResponse` interleaves JSON parsing, group-key matching, concept-id grounding, and per-item normalization in one loop. **Rec:** `STUDIO-RF-005` (Wave 3). |
| `F05` | `src/application/extraction.ts` | `INSPECTED` | `5` | `405` | `456` | S1 deterministic candidate extraction pipeline. Key symbols: `S1CandidateGenerator@97–198`, `analyzeText@236–449` (`214` lines), `selectCandidates@451–456`. | **Essential:** Sequential pipeline stages (excluded spans, sentence/token segmentation, registered matching, S1 grammar, dictionary pack hints, novelty classification). **Accidental:** Minimal. Clean, linear stage orchestrator. **Rec:** **NO-CHANGE** (keep unchanged). |
| `F06` | `src/application/hybrid-retrieval.ts` | `INSPECTED` | `3` | `1,349` | `1,545` | Shared local hybrid retrieval (exact tier + deterministic lexical + EmbeddingGemma 2 dense cosine + RRF fusion). Key symbols: `ScopedSemanticEmbeddingIndex@114–364`, `buildRetrievalCandidatesFromLibrarySnapshot@407–520`, `buildRetrievalCandidatesFromPhrasebank@537–634`, `evaluateExactMatchTier@840–896`, `retrieveHybridMatches@1101–1545` (`445` lines, `cc=106`). | **Essential:** Task-pair compatibility enforcement, freshness verification, RRF fusion (`K=60`), and exact-match tier precedence. **Accidental:** `retrieveHybridMatches` combines dense coverage auditing, lexical scoring, dense cosine scoring, RRF fusion, and concept-level deduplication in one 445-line body. **Rec:** `STUDIO-RF-007` (Wave 4). |
| `F07` | `src/application/phrasebank-discovery.ts` | `INSPECTED` | `3` | `1,031` | `1,188` | Deterministic Phrasebank search, contextual hybrid retrieval, and bounded local N-gram extraction. Key symbols: `searchPhrasebank@96–198`, `buildFilteredPhrasebankCandidates@334–514`, `evaluatePhrasebankDurableDenseEligibility@540–623`, `retrievePhrasebankContextualMatches@648–913` (`266` lines), `extractBoundedLocalNgramCandidates@1036–1188`. | **Essential:** Verified durable-vs-unsaved workspace gating for dense vectors, IMRaD/register facet filtering, bounded N-gram stopword filtering. **Accidental:** Moderate overlap between `retrievePhrasebankContextualMatches` RRF scoring loop and `F06`. **Rec:** `STUDIO-RF-007` (Wave 4). |
| `F08` | `src/application/review-inbox.ts` | `INSPECTED` | `3` | `962` | `1,120` | Shared Review Inbox coverage receipts, canonical snapshot reconciliation, and inbox item projection. Key symbols: `buildCoverageReceiptFromEvaluation@128`, `attachPlannedCanonicalBatchesToReceipt@203`, `applyCommittedBatchToReceipt@286`, `reconcileInboxReceiptsWithSnapshot@419–598` (`180` lines), `projectSharedReviewInbox@758–1058` (`301` lines, `cc=88`). | **Essential:** Multi-batch partial-commit vs full-commit reconciliation against canonical `LibrarySnapshot`, stale-revision detection. **Accidental:** `projectSharedReviewInbox` mixes receipt-to-evaluation join, target resolution, status classification, and summary counting in one 301-line function. **Rec:** `STUDIO-RF-004` (Wave 2). |
| `F09` | `src/application/shared-terminology-review.ts` | `INSPECTED` | `1` | `2,265` | `2,537` | Shared 5-field terminology review model, decision memory, field proposal builder, canonical batch planner (`<=250` ops), and post-commit reconciler. Key symbols: `verifyProtectedScientificNotation@118–212`, `buildDefaultFieldProposalsForDiscoverGroup@366–861` (`496` lines, `cc=129`), `buildSharedReviewEvaluationsFromDiscoverReview@936–1070`, `reconcileSharedReviewEvaluationsWithPrevious@1156–1260`, `planSharedReviewCanonicalApplication@1483–2305` (`823` lines, `cc=185`), `reconcileSharedReviewBatchAgainstSnapshot@2307–2537` (`231` lines, `cc=62`). | **Essential:** 5-field review contract, protected scientific notation verification, canonical op planning with homonym/duplicate safety, `<=250` op batching. **Accidental:** `823`-line `planSharedReviewCanonicalApplication` and `496`-line `buildDefaultFieldProposalsForDiscoverGroup` (which parallels `F10:1062–1520`). **Rec:** `STUDIO-RF-002` (Wave 1B). |
| `F10` | `src/application/staging-ai-review.ts` | `INSPECTED` | `2` | `1,512` | `1,719` | Staged row AI review scoping, packet planning, response grounding, and 5-field evaluation construction. Key symbols: `selectStagingAiReviewScope@330–503`, `buildStagingAiReviewPacketPlan@595–855` (`261` lines), `validateAndGroundStagingAiReviewResponse@862–1060` (`199` lines), `buildSharedReviewEvaluationsFromStagingReview@1062–1520` (`459` lines, `cc=124`), `summarizeStagingAiReviewCoverage@1522–1618`. | **Essential:** Staged-row field partitioning (`unresolved` vs `already-covered`), omission tracking (`omittedCompatibleFields`), RAM-only staging isolation. **Accidental:** `459`-line `buildSharedReviewEvaluationsFromStagingReview` duplicates the 5-field proposal state machine from `F09:444–858`. **Rec:** `STUDIO-RF-002` & `STUDIO-RF-005` (Waves 1B & 3). |
| `F11` | `src/application/staging-promotion.ts` | `INSPECTED` | `1` (`1.55 -> 1.11`) | `4,600` | `4,974` | Staged row promotion planning, plan approval verification, canonical batch attribution (`CS-A1a` helpers `@2241–3418`), crash-recovery manifest reconciliation, and canonical commit execution. Key symbols: `buildStagingPromotionPlan@775–1637` (`863` lines, `cc=95`), `verifyStagingPromotionPlanApproval@1787–2018` (`232` lines, `cc=57`), `deriveExpectedCreateExprSpecs@2118–2203`, `verifyAndDeriveCanonicalStagingBatchAttribution@3428–3467` (`40` lines, `cc=2`), `executeStagingPromotionPlan@3959–4974` (`1,016` lines across 7 nested steps). | **Essential:** Single-writer canonical promotion, fail-closed plan digest & op attribution, idempotent crash-recovery manifest verification. **Accidental:** 4,974 lines co-locating 5 distinct sub-domains in one file; verbatim duplication between `buildStagingPromotionPlan@960–1034` and `deriveExpectedCreateExprSpecs@2118–2203`; duplicated trusted-payload vs immutable-snapshot row verifiers (`@2837–3035`); duplicated manifest/receipt expected-op builders (`@4307–4348` vs `@4775–4803`). **Rec:** `STUDIO-RF-001` (Wave 1A). |
| `F12` | `src/application/staging-reconciliation.ts` | `INSPECTED` | `3` | `1,362` | `1,559` | Staged row vs canonical `LibrarySnapshot` reconciliation, 5-layer field diffing, and synthetic 2,000-row workload generation. Key symbols: `resolveCanonicalConceptIndex@199–337`, `buildFieldDiffsForConcept@339–437`, `reconcileStagingCollection@605–1284` (`680` lines, `cc=125`), `projectStagedRowToSharedReviewTarget@1286–1342`, `buildG04Synthetic2000RowWorkload@1460–1559`. | **Essential:** Deterministic 9-classification row reconciliation (`exact-match`, `enrichment-candidate`, `homonym-conflict`, `merge-redirected`, etc.) and Turkish-aware normalization. **Accidental:** `680`-line `reconcileStagingCollection` inlines 6 classification branches and recommendation synthesis in a single loop. **Rec:** `STUDIO-RF-005` (Wave 3). |
| `F13` | `src/application/writing-qa-bilingual.ts` | `INSPECTED` | `3` | `1,218` | `1,322` | Deterministic bilingual (EN-TR / TR-EN) terminology, notation, placeholder, and numeric consistency QA. Key symbols: `normalizeNumericSurface@111–177`, `extractNumericTokens@179–219`, `findTurkishCaseInsensitiveLexicalMatches@263–330`, `runBilingualConsistencyQaCheck@332–1322` (`991` lines, `cc=164`). | **Essential:** Turkish morphological inflection matching, ICU/printf/Mustache placeholder parity, decimal/thousand-separator locale normalization (`1,250.5` vs `1.250,5`). **Accidental:** `991`-line `runBilingualConsistencyQaCheck` duplicates source-vs-target and target-vs-source loops for Turkish morphology (`@564–654`), placeholders (`@1008–1075`), and numbers (`@1098–1213`). **Rec:** `STUDIO-RF-006` (Wave 3). |
| `F14` | `src/application/writing-qa-editorial.ts` | `INSPECTED` | `3` | `693` | `761` | IMRaD section segmentation, WP05/WP06 editorial policy loading, and deterministic single-document editorial QA. Key symbols: `mapHeadingTextToSectionScope@70–164`, `segmentMarkdownByHeadings@166–201`, `loadWp06PolicyFromWorkspace@234–322`, `runEditorialAndPhraseQaCheck@392–761` (`370` lines, `cc=75`). | **Essential:** IMRaD heading classification (EN + TR headings), protected canonical term exemption during avoid-form checks, section-scoped rule matching. **Accidental:** `runEditorialAndPhraseQaCheck` combines termbase consistency scan, editorial rule scan, and phrase-pattern scan in one function. **Rec:** `STUDIO-RF-006` (Wave 3). |
| `F15` | `src/features/enrichment/enrichment-controller.ts` | `INSPECTED` | `3` | `933` | `1,016` | Controlled Enrichment batch session controller (`<=50` concepts). Key symbols: `EnrichmentSessionController@116–1016` (`buildBatchProposal@470–693`, `offerPreCommitBackup@702–768`, `approveAndApplyCommit@782–1015`). | **Essential:** Pre-commit backup gate, `verifyLiveDispatchGate`, `RevisionReconciliationController` single-writer commit lock, stale-revision invalidation. **Accidental:** Pre-commit backup + live dispatch gate + commit lock skeleton (`@702–1015`) parallels `F17:998–1537`. **Rec:** `STUDIO-RF-009` (Wave 4). |
| `F16` | `src/features/enrichment/EnrichmentWorkspace.tsx` | `INSPECTED` | `3` | `1,500` | `1,581` | Controlled Enrichment UI workspace. Key symbols: `EnrichmentWorkspace@62–1581`. | **Essential:** Gap filter selection, per-concept inline field entry, pre-commit backup modal, and batch diff review. **Accidental:** Single `1,520`-line component rendering queue table, inline editor, AI review drawer, and approval modal together. **Rec:** `STUDIO-RF-010` (Wave 5). |
| `F17` | `src/features/exchange/data-operations-controller.ts` | `INSPECTED` | `2` | `1,396` | `1,537` | Data Operations (JSON/TBX/CSV import, backup, restore, multi-batch `<=250` op sequential commit) session controller. Key symbols: `DataOperationsSessionController@253–1537` (`uploadIntakeFile@571–912`, `offerPreCommitBackup@998–1127`, `approveAndApply@1129–1537`). | **Essential:** Multi-batch `<=250` op sequential progression, uncommitted classification drift detection on live revision changes, mandatory backup-before-destructive-restore. **Accidental:** `409`-line `approveAndApply` and `342`-line `uploadIntakeFile` interleaving format dispatch, preview reconciliation, and batch-slot state transitions. **Rec:** `STUDIO-RF-009` (Wave 4). |
| `F18` | `src/features/exchange/DataOperationsPanel.tsx` | `INSPECTED` | `5` | `1,009` | `1,072` | Data Operations UI panel (Export, Import & Reconcile, Backup & Restore tabs). Key symbols: `DataOperationsPanel@103–1072`. | **Essential:** Explicit synthetic-data consent checkboxes, two-step backup + commit controls, multi-batch progress bar. **Accidental:** Low (`score=5`); UI delegates state machine to `DataOperationsSessionController` (`F17`). **Rec:** **HOLD / NO-CHANGE** (already score `5`; keep stable while `F17` is refactored). |
| `F19` | `src/features/exchange/StagingCollectionsWorkspace.tsx` | `INSPECTED` | `2` | `3,829` | `4,021` | Staging Collections UI workspace (intake modal, collection tabs, 2,000-row virtual/paginated table, 5-layer inspector, recovery bundle modal, promotion modal). Key symbols: `StagingCollectionsWorkspace@144–3993` (`3,850` lines), `ColumnSelectField@3995–4021`. | **Essential:** Cross-store coordination (`termforge-staging-v1` + `termforge-lexicon-v2` + `termforge-review-inbox-v1`), recovery bundle verification, 5-layer decision inspector. **Accidental:** `3,850`-line monolithic component with 60+ `useState`/`useMemo` hooks and 5 major sub-surfaces rendered inline. **Rec:** `STUDIO-RF-010` (Wave 5). |
| `F20` | `src/features/exchange/StagingPromotionAndAiPanel.tsx` | `INSPECTED` | `3` | `2,367` | `2,495` | Staging AI Review & Promotion readiness sub-panel. Key symbols: `StagingPromotionAndAiPanel@154–2495` (`2,342` lines). | **Essential:** RAM-only staging AI evaluation state (`ramEvaluationsByScopedKey`), multi-packet sequential execution, 5-field approval mapping to staged row decisions. **Accidental:** `60`-line `providerCapability` memo (`@298–360`) and `62`-line consent-key memo (`@612–673`) duplicated verbatim with `F28` and `F22`. **Rec:** `STUDIO-RF-008` (Wave 4). |
| `F21` | `src/features/extraction/ai-review-controller.ts` | `INSPECTED` | `6` (`6.04`) | `809` | `904` | Pure packet-execution ledger reducer and `DiscoverAiPlanExecutionController` for multi-packet AI review runs. Key symbols: `reduceAiReviewLedger@126–229`, `summarizeAiReviewLedger@235–295`, `DiscoverAiPlanExecutionController@393–904` (`512` lines). | **Essential:** Generation/epoch fencing, `AbortController` lifecycle, sequential packet loop with partial-result preservation on mid-run failure. **Accidental:** Low (`score=6.04`); already acts as the shared execution controller for `F22`, `F28`, and `F20`. **Rec:** **NO-CHANGE** (preserve as stable shared controller). |
| `F22` | `src/features/extraction/AiReviewPanel.tsx` | `INSPECTED` | `4` (`4.04`) | `2,351` | `2,557` | Discover AI Review panel (post-`M01–M06` modularization). Key symbols: `AiReviewPanel@152–2557` (`2,406` lines; delegates pure projections and sub-sections to `ai-review-panel-helpers.ts` and `AiReviewPanelSections.tsx`). | **Essential:** Discover run scope selection (`recommended-top-n`, `selected-groups`, `filtered-visible`, `full-run`), local heuristic fallback, RAM Review Inbox publishing. **Accidental:** Shares duplicated provider-capability/consent-context plumbing with `F20` and `F28`. **Rec:** `STUDIO-RF-008` (Wave 4 shared hook extraction only; do not redo `M01–M06`). |
| `F23` | `src/features/extraction/CandidateTable.tsx` | `INSPECTED` | `7` | `908` | `966` | Paginated grouped & flat candidate occurrence table with anchored page preservation. Key symbols: `CandidateTable@85–966`. | **Essential:** `resolveAnchoredPage` pagination stability across group mutations, O(C+E) precomputed concept labels, keyboard/row actions. **Accidental:** Very low (`score=7`). **Rec:** **NO-CHANGE** (healthy score `7` component). |
| `F24` | `src/features/extraction/DiscoverInspector.tsx` | `INSPECTED` | `5` | `875` | `919` | Contextual candidate occurrence inspector with duplicate preflight and local hybrid terminology retrieval. Key symbols: `DiscoverInspector@62–919`. | **Essential:** Exact span context window (`+-80` chars), homonym override preflight, user-triggered local query embedding. **Accidental:** Local semantic query `AbortController` + freshness identity lifecycle (`@140–253`) is duplicated across `F27`, `F31`, and `F34`. **Rec:** `STUDIO-RF-008` (Wave 4 shared local query hook; otherwise keep unchanged). |
| `F25` | `src/features/extraction/ExtractionWorkspace.tsx` | `INSPECTED` | `4` (`4.23`) | `2,472` | `2,638` | Discover terminology extraction workspace (`research`, `reading`, `ai-assistance` layouts, bulk sequential approval queue, opt-in source retention). Key symbols: `ExtractionWorkspace@158–2638`. | **Essential:** Web Worker NLP lifecycle, `RevisionReconciliationController` single-writer lock, multi-batch canonical approval queue, Global Search focus-intent consumption. **Accidental:** Policy-reset boilerplate (`clearActiveRunForPolicyChange` vs inline resets in `handleSourceTextChange`/`handleFileChange`/`handleAnalyze`). **Rec:** `STUDIO-RF-010` (Wave 5). |
| `F26` | `src/features/global-search/GlobalSearchProvider.tsx` | `INSPECTED` | `3` | `820` | `910` | Root `Cmd/Ctrl+K` Global Search command palette provider, unsaved-navigation guard registry, and one-shot focus-intent router. Key symbols: `GlobalSearchProvider@117–910`. | **Essential:** Cross-route unsaved-change confirmation dialog, debounced (`220ms`) ephemeral query vector lifecycle, epoch-checked focus intents. **Accidental:** Combines 3 distinct responsibilities (canonical/session inventory subscription, debounced semantic embedding, and unsaved-navigation guard modal) in one provider body. **Rec:** `STUDIO-RF-010` (Wave 5). |
| `F27` | `src/features/library/LibraryWorkspace.tsx` | `INSPECTED` | `5` (`5.84`) | `1,240` | `1,315` | Canonical Lexicon workspace (`concepts`, `expressions`, `duplicates`, `review-inbox`, `ai-review` views). Key symbols: `LibraryWorkspace@68–1315`. | **Essential:** Single-writer `LibraryMutationGuard`, sequential `SharedReviewBatchGroup` canonical commit queue, Global Search concept/expression focus routing. **Accidental:** Local semantic query lifecycle (`@405–525`) duplicates `F24`/`F31`/`F34`. **Rec:** `STUDIO-RF-008` (Wave 4 shared local query hook; already score `5.84`). |
| `F28` | `src/features/library/SavedLexiconAiReviewPanel.tsx` | `INSPECTED` | `3` | `2,384` | `2,514` | Saved Lexicon AI Review panel (bilingual gaps, missing metadata, homonym/duplicate review, selected concepts, full-lexicon batching). Key symbols: `SavedLexiconAiReviewPanel@141–2514` (`2,374` lines). | **Essential:** Saved-concept target projection, opt-in durable persistence to `termforge-review-inbox-v1`, multi-batch canonical application planning. **Accidental:** `60`-line `providerCapability` memo (`@406–465`), consent-context key builder (`@659–720`), and packet-progress UI duplicated with `F20` and `F22`. **Rec:** `STUDIO-RF-008` (Wave 4). |
| `F29` | `src/features/local-model/local-model-installer.ts` | `INSPECTED` | `3` | `1,301` | `1,451` | Local EmbeddingGemma 2 ONNX model installer, loopback directory probe (`/api/local-model`), OPFS/CacheStorage verifier, and SHA-256 manifest validator. Key symbols: `LocalModelInstallationController@208–1451` (`verifyCachedInstallation@507–656`, `probeAndReuseLoopbackDirectory@743–939`, `startInstall@991–1315`). | **Essential:** Exact 7-asset SHA-256 verification, zero-network loopback reuse vs explicit opt-in download, storage quota preflight. **Accidental:** Repeated 7-asset manifest iteration and status-transition boilerplate across `verifyCachedInstallation`, `probeAndReuseLoopbackDirectory`, and `startInstall`. **Rec:** `STUDIO-RF-007` (Wave 4). |
| `F30` | `src/features/local-model/transformers-embeddinggemma2.ts` | `INSPECTED` | `2` | `1,531` | `1,752` | Local EmbeddingGemma 2 (`@huggingface/transformers@4.3.2`) Q4 ONNX runtime controller (WebGPU / verified WASM). Key symbols: `formatEmbeddingPrompt@185–238`, `partitionPromptsIntoTokenSafeBatches@251–335`, `LocalModelInferenceController@754–1752` (`initializeRuntime@895–1236`, `embedBatch@1282–1585`, `runSyntheticDiagnostic@1591–1732`). | **Essential:** Strict offline `env.allowRemoteModels = false` fencing, Custom `env.fetch` serving verified local bytes only, L2 normalization & finite-float validation, WebGPU-to-WASM fallback guard. **Accidental:** `342`-line `initializeRuntime` and `304`-line `embedBatch` mix custom asset-fetch interception, ONNX session lifecycle, and vector post-processing in one class. **Rec:** `STUDIO-RF-007` (Wave 4). |
| `F31` | `src/features/phrasebank/PhrasebankWorkspace.tsx` | `INSPECTED` | `3` | `1,763` | `1,872` | Academic Phrasebank & Editorial Policy workspace (phrases, editorial profiles/rules, bounded N-gram demo, portable JSON save/reopen, opt-in durable IndexedDB store). Key symbols: `PhrasebankWorkspace@89–1848`, `PhrasebankEntryInspector@1850–1872`. | **Essential:** Independent `phrasebank_workspaces` persistence boundary (zero canonical Lexicon writes), reviewed proposal approval gate, contextual hybrid retrieval. **Accidental:** `1,760`-line component rendering 4 tabs and duplicating the local semantic query lifecycle (`@444–615`). **Rec:** `STUDIO-RF-008` & `STUDIO-RF-010` (Waves 4 & 5). |
| `F32` | `src/features/semantic-index/semantic-index-coordinator.ts` | `INSPECTED` | `3` | `1,945` | `2,187` | Shared bounded incremental semantic index coordinator (`retrieval-document` + `sts-similarity` spaces, opt-in derived IndexedDB cache for Lexicon/Phrasebank, RAM-only Discover candidates/queries). Key symbols: `SemanticIndexCoordinator@241–2187` (`reconcileAndSchedule@840–1385`, `runWorkerLoop@1387–1785`, `embedFocusedQuery@1835–2010`). | **Essential:** Strict RAM-only boundary for Discover candidates/queries vs opt-in derived cache for approved Lexicon/Phrasebank, epoch/generation cancellation, bounded batch scheduling (`<=16` items). **Accidental:** `546`-line `reconcileAndSchedule` and `399`-line `runWorkerLoop` repeat source-partition reconciliation for Lexicon (`retrieval-document` + `sts-similarity`), Phrasebank, and Discover RAM groups. **Rec:** `STUDIO-RF-007` (Wave 4). |
| `F33` | `src/features/ui-locale/locale-catalog.ts` | `INSPECTED` | `9` (`9.69`) | `5,721` | `5,731` | Static bilingual UI translation catalog (`EN` and `TR` message maps + `translate` lookup). Key symbols: `EN@11–2856`, `TR@2858–5703`, `translate@5707–5709`. | **Essential:** Compile-time key parity between `EN` and `TR` (`Record<UiMessageKey, string>`). **Accidental:** None (`cc=1`, CodeScene score `9.69`). Large physical line count is purely static dictionary data. **Rec:** **NO-CHANGE** (do not split static catalog). |
| `F34` | `src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx` | `INSPECTED` | `4` | `1,237` | `1,305` | Read-only Academic Studio contextual LLM advisory panel (`<=1,200` char passage window, `<=12` scoped concepts, SHA-256 payload digest consent). Key symbols: `ContextualLlmAdvisoryPanel@102–1305`. | **Essential:** Synchronous `payloadRef === canonicalPayload` digest binding, read-only advisory invariant (zero canonical/policy writes), local hybrid concept lookup. **Accidental:** Local semantic query lifecycle (`@268–438`) duplicates `F24`/`F27`/`F31`. **Rec:** `STUDIO-RF-008` (Wave 4 shared local query hook). |
| `F35` | `src/features/writing-qa/WritingQaWorkspace.tsx` | `INSPECTED` | `5` (`5.00`) | `1,139` | `1,212` | Academic Studio deterministic writing QA workspace (single-document & bilingual-pair modes, findings table/inspector, advisory export). Key symbols: `HighlightedTextBox@83–121`, `WritingQaWorkspace@123–1212`. | **Essential:** Session-only manuscript boundary, read-only canonical snapshot sync, bilingual alignment guard. **Accidental:** Low (`score=5.00`); state machine already lives in `WritingQaSessionController`. **Rec:** **HOLD / NO-CHANGE** (keep at score `5.00`). |
| `F36` | `src/server/siwc/siwc-runtime.ts` | `INSPECTED` | `4` | `1,089` | `1,135` | Loopback-only ChatGPT Sign-In (`chatgpt-siwc`) PKCE OAuth, token refresh, and Codex Responses API (`invokeSiwcJson`) runtime. Key symbols: `validateIdToken@210–259`, `finishSiwcAuthorization@340–436`, `ensureFreshSiwcCredentials@438–512`, `fetchSiwcModels@555–588`, `invokeSiwcJson@610–1088` (`479` lines, `cc=106`). | **Essential:** Loopback origin & PKCE state binding, strict `store: false`, content-type & error-code classification (`context_length_exceeded`, `insufficient_quota`, `rate_limit_exceeded`). **Accidental:** `invokeSiwcJson` duplicates 75 lines of JSON envelope parsing (`@788–864` vs `@899–974`) and 30 lines of SSE completion validation (`@756–787` vs `@882–898`) between explicit `content-type` and empty `content-type` branches. **Rec:** `STUDIO-RF-012` (Wave 3 surgical server cleanup). |
| `F37` | `tests/ee2/tf-ou01-localization-coverage.spec.ts` (`tests/e2e/tf-ou01-localization-coverage.spec.ts`) | `INSPECTED` | `10` (`10.0`) | `339` | `354` | Chromium E2E localization parity & raw-key leak regression suite across all primary routes. | **Essential:** Route-by-route EN/TR toggle and raw-key assertion coverage. **Accidental:** None (`score=10.0`). **Rec:** **NO-CHANGE** (perfect score `10.0` test file). |

---

## 4. Cross-File Analysis

### 4.1 Cohesive Architectural Clusters
The 37 files form **six cohesive architectural clusters** plus a **4-file No-Change group**:

1. **Cluster C1 — Staging Promotion, Reconciliation & Durable Staging Storage (`F11`, `F03`, `F12`):**
   - `F12` (`staging-reconciliation.ts`) reconciles staged rows against `LibrarySnapshot` and produces 5-layer field diffs and row classifications.
   - `F11` (`staging-promotion.ts`) consumes reconciled rows to build `StagingPromotionPlan`, verifies plan approval digests (`verifyStagingPromotionPlanApproval`), derives and verifies canonical op attribution (`verifyAndDeriveCanonicalStagingBatchAttribution` + the 18 `CS-A1a` helpers), reconciles crash-recovery manifests (`recoverPendingPromotionManifestFromSnapshot`), and executes canonical commits (`executeStagingPromotionPlan`).
   - `F03` (`staging-collections-store.ts`) persists `StagingCollection`, `StagingPromotionReceipt`, and `StagingPendingPromotionManifest` in `termforge-staging-v1` (Dexie & InMemory) and validates portable recovery bundles.
2. **Cluster C2 — Shared 5-Field Terminology Review, AI Packet Grounding & Review Inbox (`F09`, `F10`, `F04`, `F08`, `F02`):**
   - `F04` (`discover-ai-review.ts`) and `F10` (`staging-ai-review.ts`) plan bounded AI packets and ground provider JSON responses against exact input group/row/concept inventories.
   - `F09` (`shared-terminology-review.ts`) and `F10` (`staging-ai-review.ts`) construct 5-field proposals (`en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`, plus `concept-link` in Discover) with scientific notation and prompt-injection checks, and `F09` plans canonical `ChangePayload` batches (`planSharedReviewCanonicalApplication`) and reconciles committed batches (`reconcileSharedReviewBatchAgainstSnapshot`).
   - `F08` (`review-inbox.ts`) and `F02` (`review-inbox-store.ts`) manage coverage receipts, snapshot reconciliation, and opt-in durable persistence (`termforge-review-inbox-v1`) for `saved-lexicon` evaluations and RAM-only projection for `discover-run` evaluations.
3. **Cluster C3 — Local EmbeddingGemma 2 Runtime, Semantic Index & Hybrid Retrieval (`F06`, `F07`, `F29`, `F30`, `F32`):**
   - `F29` (`local-model-installer.ts`) verifies/installs the 7 pinned EmbeddingGemma 2 ONNX assets.
   - `F30` (`transformers-embeddinggemma2.ts`) runs offline Q4 inference and enforces token-safe batching and L2 vector validation.
   - `F32` (`semantic-index-coordinator.ts`) schedules bounded incremental indexing across Lexicon (`retrieval-document` + `sts-similarity`), Phrasebank (`retrieval-document`), and RAM-only Discover groups.
   - `F06` (`hybrid-retrieval.ts`) and `F07` (`phrasebank-discovery.ts`) execute exact-tier, deterministic lexical, and compatible dense cosine retrieval with RRF fusion.
4. **Cluster C4 — Deterministic Academic Writing QA & Loopback SIWC Runtime (`F13`, `F14`, `F36`):**
   - `F13` (`writing-qa-bilingual.ts`) and `F14` (`writing-qa-editorial.ts`) run pure, deterministic bilingual and single-document QA checks (zero canonical writes).
   - `F36` (`siwc-runtime.ts`) provides the loopback-only PKCE OAuth and Codex Responses API client used by AI review and Studio advisory routes.
5. **Cluster C5 — AI Review & Local Semantic UI Panels (`F20`, `F21`, `F22`, `F24`, `F27`, `F28`, `F34`):**
   - `F21` (`ai-review-controller.ts`) provides the shared packet-execution state machine used by `F22` (`AiReviewPanel.tsx`), `F28` (`SavedLexiconAiReviewPanel.tsx`), and `F20` (`StagingPromotionAndAiPanel.tsx`).
   - `F24` (`DiscoverInspector.tsx`), `F27` (`LibraryWorkspace.tsx`), `F31` (`PhrasebankWorkspace.tsx`), and `F34` (`ContextualLlmAdvisoryPanel.tsx`) consume `semanticIdx.embedFocusedQuery` for user-triggered local hybrid retrieval.
6. **Cluster C6 — Primary Mutation Controllers & Multi-Surface Workspaces (`F15`, `F16`, `F17`, `F18`, `F19`, `F25`, `F26`, `F31`, `F35`):**
   - `F15` (`enrichment-controller.ts`) and `F17` (`data-operations-controller.ts`) coordinate pre-commit backups, `verifyLiveDispatchGate`, and `RevisionReconciliationController` canonical commits.
   - `F16`, `F19`, `F25`, `F26`, `F31` are the large stateful React workspace orchestrators.

### 4.2 Dependency & Authority Map

```
[Domain Layer: src/domain/*] (Pure types, normalization, canonical rules, SHA-256 digests)
       ^
       |
[Application Layer: src/application/*]
  ├── Cluster C3: hybrid-retrieval (F06) <-- phrasebank-discovery (F07), discover-ai-review (F04)
  ├── Cluster C2: shared-terminology-review (F09) <-- review-inbox (F08), staging-ai-review (F10), discover-ai-review (F04)
  ├── Cluster C1: staging-reconciliation (F12) <-- staging-promotion (F11), staging-ai-review (F10)
  └── Cluster C4: writing-qa-bilingual (F13), writing-qa-editorial (F14)
       ^
       |
[Adapters Layer: src/adapters/*]
  ├── markdown (F01): 1:1 UTF-16 offset document parser
  ├── review-inbox-store (F02): termforge-review-inbox-v1 (imports F08, F09)
  └── staging-collections-store (F03): termforge-staging-v1 (imports F11, F12)
       ^
       |
[Feature Controllers & Providers: src/features/*]
  ├── local-model-installer (F29) -> transformers-embeddinggemma2 (F30) -> semantic-index-coordinator (F32)
  ├── ai-review-controller (F21) -> AiReviewPanel (F22), SavedLexiconAiReviewPanel (F28), StagingPromotionAndAiPanel (F20)
  ├── enrichment-controller (F15) -> EnrichmentWorkspace (F16)
  ├── data-operations-controller (F17) -> DataOperationsPanel (F18)
  └── GlobalSearchProvider (F26) <-> ExtractionWorkspace (F25), LibraryWorkspace (F27), PhrasebankWorkspace (F31), WritingQaWorkspace (F35)
```

- **Canonical Write Authority Invariant:** All canonical mutations to `termforge-lexicon-v2` flow exclusively through `proposeChange` -> explicit human approval -> `applyChange` under `RevisionReconciliationController` / `LibraryMutationGuard`. Neither `PhrasebankWorkspace` (`F31`), `WritingQaWorkspace` (`F35`), `ContextualLlmAdvisoryPanel` (`F34`), nor `GlobalSearchProvider` (`F26`) ever writes to `termforge-lexicon-v2`.

### 4.3 Duplicate vs Intentionally Distinct Logic — Explicit Policy Table ("When NOT to Unify")

| Comparison Pair / Group | What Is Genuinely Duplicated (Unify / Extract) | What Is Intentionally Distinct (DO NOT Unify) | Explicit Boundary Rule ("When NOT to Unify") |
| :--- | :--- | :--- | :--- |
| **1. `F11` `buildStagingPromotionPlan@960–1034` vs `deriveExpectedCreateExprSpecs@2118–2203`** | Exact `75`-line `create-concept` expression spec derivation (`rowDefaultLang`, bilingual/synonym/abbreviation candidates, `(langKey, normText)` deduplication). | `buildStagingPromotionPlan` subsequently allocates `exprId = allocId('expr')` and emits `createExpression` / `assertExpression` canonical ops, whereas `deriveExpectedCreateExprSpecs` returns the expected spec array for attribution verification. | **Unify the spec derivation** by having `buildStagingPromotionPlan` call `deriveExpectedCreateExprSpecs(row)` and map each spec to `createExpression` + optional `assertExpression`. **Do NOT** merge plan generation with post-commit attribution verification. |
| **2. `F09` `buildDefaultFieldProposalsForDiscoverGroup@366–861` vs `F10` `buildSharedReviewEvaluationsFromStagingReview@1062–1520`** | Per-field proposal validation pipeline: `detectPromptInjectionAttempt`, `verifyProtectedScientificNotation`, normalized baseline comparison, and status transition (`assessment-only`, `fill-missing`, `conflict-flagged`, `abstained`, `omitted-by-provider`) for `en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`. | Discover (`F09`) includes a 6th field (`concept-link`), decision-memory advisory matching (`matchDecisionMemoryAdvisory`), and occurrence-level evidence snippets. Staging (`F10`) operates on 5 fields, tracks `omittedCompatibleFields` from `partitionStagingFieldsAfterLocalReconciliation`, and binds to `rowBaselineDigest`. | Extract a shared **per-field proposal evaluation helper** (`evaluateSharedFieldProposalSpec`) for the 5 common field kinds, while keeping `concept-link` and decision-memory advisory in `F09` and `omittedCompatibleFields` / `rowBaselineDigest` binding in `F10`. **Never** collapse `StagingAiReviewEvaluation` and Discover `SharedReviewEvaluation` target identities. |
| **3. AI Review Panels: `F20` (`StagingPromotionAndAiPanel.tsx`), `F22` (`AiReviewPanel.tsx`), `F28` (`SavedLexiconAiReviewPanel.tsx`)** | 1) `60`-line `providerCapability` resolution memo (`F20:298–360`, `F28:406–465`, `F22:605–650`).<br>2) `activeConsentContext` / `activeConsentKey` binding to `plan.planDigest` + provider + ChatGPT account/credential epoch + sessionEpoch (`F20:612–673`, `F22:1063–1142`, `F28:659–720`). | **Persistence & Grounding Targets:**<br>- `F22` grounds against `ExtractionRun` and publishes `sourceKind: 'discover-run'` into the **RAM-only** Review Inbox.<br>- `F28` grounds against `SavedLexiconReviewTarget` and persists `sourceKind: 'saved-lexicon'` into **opt-in durable `termforge-review-inbox-v1`**.<br>- `F20` grounds against `StagingAiReviewTarget`, stores evaluations strictly in **component RAM (`ramEvaluationsByScopedKey`)**, and maps approved fields into staged row `fieldDecisions` in `termforge-staging-v1`—**never** writing staged rows to `termforge-review-inbox-v1`. | Extract a pure `useAiProviderCapabilityAndConsent` hook (or pure helper functions in `src/features/ai-session/`) for provider readiness and consent-key derivation. **NEVER** create a single "UniversalAiReviewPanel" component or unify the post-execution persistence callbacks across Discover, Saved Lexicon, and Staging. |
| **4. Pre-Commit Backup & Commit Controllers: `F15` (`enrichment-controller.ts`) vs `F17` (`data-operations-controller.ts`)** | Pre-commit backup generation (`generateVerifiedBackupBundle`), backup offer state machine (`backupOffered`, `preCommitBackupSkipped`), and `verifyLiveDispatchGate` preflight before acquiring `RevisionReconciliationController.runCommit`. | `F15` executes a **single canonical batch** (`<=50` enrichment targets, `<=250` ops) and reconciles session enrichment entries. `F17` executes **sequential multi-batch slots** (`<=250` ops per slot across `N` batches), re-verifies uncommitted batch classification drift on intermediate revision changes, and supports destructive restore flows. | Extract a shared **pre-commit backup & dispatch-gate helper** (`preparePreCommitBackupOffer`, `verifyPreCommitGateBeforeApply`), but **DO NOT** merge `EnrichmentSessionController` and `DataOperationsSessionController` into a single controller class. |
| **5. Local Semantic Query Lifecycles: `F24`, `F27`, `F31`, `F34` vs `F26` (`GlobalSearchProvider.tsx`)** | `F24` (`DiscoverInspector`), `F27` (`LibraryWorkspace`), `F31` (`PhrasebankWorkspace`), and `F34` (`ContextualLlmAdvisoryPanel`) all implement an **explicit user-button-triggered** `AbortController` + `requestIdRef` + `liveIdentityRef` + freshness-checked `embedFocusedQuery` hook. | `F26` (`GlobalSearchProvider`) implements an **opt-in debounced (`220ms`) auto-triggered** query embedding tied to modal `openTokenRef` and `acceptedSemanticIdentity`. Furthermore, `F24`/`F27` query the Lexicon scope, `F31` checks verified durable Phrasebank eligibility (`evaluatePhrasebankDurableDenseEligibility`), and `F34` blocks dense queries when `usingSyntheticDemoSnapshot` is true. | Extract a parameterized `useExplicitLocalSemanticQuery<TIdentity>` hook for the 4 explicit button-triggered consumers (`F24`, `F27`, `F31`, `F34`) that accepts a caller-supplied `isIdentityFresh(captured, current)` predicate. **Do NOT** force `GlobalSearchProvider` (`F26`)'s debounced modal lifecycle into that hook. |
| **6. Storage Adapters: `F02` (`review-inbox-store.ts`) vs `F03` (`staging-collections-store.ts`)** | Within `F02`, `InMemoryReviewInboxStore` and `DexieReviewInboxStore` duplicate `F02`'s own validation/quota/reconciliation pipeline. Within `F03`, `InMemoryStagingCollectionsStore` and `DexieStagingCollectionsStore` duplicate `F03`'s own collection/row/manifest validation prechecks. | `F02` (`termforge-review-inbox-v1`) stores `saved-lexicon` evaluations and coverage receipts with a `500`-receipt / `200`-proposal cap and generation purging. `F03` (`termforge-staging-v1`) stores staged collections, rows, promotion receipts, and pending manifests with async SHA-256 collection integrity (`verifyCollectionIntegrityAsync`). | **Unify `InMemory` and `Dexie` pre-transaction validation inside `F02`**, and separately **unify `InMemory` and `Dexie` pre-transaction validation inside `F03`**. **NEVER** merge `termforge-review-inbox-v1` and `termforge-staging-v1` into a combined storage adapter or cross-store transaction. |

### 4.4 Shared Interface Impact
- **Zero Public Contract Breakage Policy:** Every proposal in Section 5 preserves existing exported function signatures, parameter types, return types, error codes, and React component props on the 37 files. Where internal sub-modules are extracted (e.g., `src/application/staging-promotion/*`, `src/application/shared-review/*`, `src/adapters/storage/staging-collections-allowlist.ts`), the parent file (`F11`, `F09`, `F03`, `F02`) remains the authoritative public facade and re-exports any symbol imported by external callers or tests.

---

## 5. Prioritized Refactoring Proposals (`STUDIO-RF-001` through `STUDIO-RF-012`)

### `STUDIO-RF-001`: Staging Promotion Internal Modularization & Planner/Verifier Deduplication (`F11`)
- **Priority & Wave:** Priority 1 — **Wave 1A**
- **Target File:** `F11` (`src/application/staging-promotion.ts`, `4,974` physical lines, CodeScene score `1` / map `1.11`)
- **Problem Statement & Source Evidence:**
  1. `F11` co-locates five distinct sub-domains in one `4,974`-line file:
     - 5-layer row inspector projection (`resolveHumanSelectedFieldValue@471`, `projectRowToFiveLayerInspector@540`),
     - promotion plan construction & approval digest verification (`buildStagingPromotionPlan@775–1637`, `cc=95`; `approveStagingPromotionPlan@1692`; `verifyStagingPromotionPlanApproval@1787–2018`, `cc=57`),
     - canonical batch attribution & historical receipt verification (`deriveExpectedCreateExprSpecs@2118–2203`, the 18 `CS-A1a` helpers `@2241–3418`, `verifyAndDeriveCanonicalStagingBatchAttribution@3428–3467`, `isExistingStagingReceiptFullyVerified@3469`, `verifyRecordedStagingPromotionStatusAgainstSnapshot@3584`),
     - snapshot reconciliation & crash-recovery manifest matching (`reconcileStagingPromotionWithCanonicalSnapshot@3683`, `recoverPendingPromotionManifestFromSnapshot@3821`), and
     - single-writer commit execution (`executeStagingPromotionPlan@3959–4974`, `1,016` lines).
  2. `buildStagingPromotionPlan` (`F11:960–1034`) duplicates `deriveExpectedCreateExprSpecs` (`F11:2118–2203`) verbatim (`75` lines).
  3. `verifyCreatedStagedRowAgainstTrustedPayload` (`F11:2837–2931`, `cc=21`) and `verifyCreatedStagedRowAgainstImmutableSnapshot` (`F11:2933–3035`, `cc=25`) duplicate primary expression, subjectField, definition, and `secAddByExprId` checks.
  4. `buildPendingManifestSpec` (`F11:4307–4348`) and post-commit receipt construction in `commitAuthorizedProposalUnderLock` (`F11:4775–4803`) duplicate expected-op spec construction.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Fail-closed SHA-256 plan digests, exact per-op canonical attribution, and crash-recovery manifest verification.
  - *Accidental:* Keeping all 5 sub-domains and all 18 `CS-A1a` attribution helpers inside one `4,974`-line file and maintaining two copies of `create-concept` expression spec derivation and expected-op mapping.
- **Concrete Refactoring Design:**
  1. **Deduplicate `create-concept` expression spec derivation:** Replace `F11:960–1034` inside `buildStagingPromotionPlan` with a direct call to `deriveExpectedCreateExprSpecs(row)`, mapping the returned `ExpectedCreateExprSpec[]` to `createExpression` + optional `assertExpression` canonical ops.
  2. **Decompose `buildStagingPromotionPlan` (`cc=95 -> <=20`) and `verifyStagingPromotionPlanApproval` (`cc=57 -> <=15`):** Extract pure per-outcome row planners (`planCreateConceptPromotionRow`, `planModifyConceptPromotionGroup`, `validateRowPromotionEligibility`) and approval prechecks (`verifyApprovedPlanEligibilityAndEvidence`, `verifyApprovedPlanPayloadParity`).
  3. **Deduplicate `CS-A1a` trusted-payload vs immutable-snapshot row verifiers:** Unify the common concept/primary-expression/subjectField/definition/assertion-ID checks between `verifyCreatedStagedRowAgainstTrustedPayload` and `verifyCreatedStagedRowAgainstImmutableSnapshot` via a shared `verifyCreatedConceptCoreAndSecondarySpecs` helper, and decompose `verifyModifyConceptGroup` (`cc=48 -> <=15`) and `verifyOpAgainstExpectedSpec` (`cc=40 -> <=15`) by op kind.
  4. **Extract cohesive internal sub-modules under `src/application/staging-promotion/` while keeping `src/application/staging-promotion.ts` as the 100% compatible public facade:**
     - `src/application/staging-promotion/promotion-attribution.ts` (moves `deriveExpectedCreateExprSpecs`, the `CS-A1a` attribution helpers `@2241–3418`, and `verifyAndDeriveCanonicalStagingBatchAttribution`),
     - `src/application/staging-promotion/promotion-planner.ts` (moves `buildStagingPromotionPlan`, `approveStagingPromotionPlan`, `verifyStagingPromotionPlanApproval`, and their focused row-planning helpers),
     - `src/application/staging-promotion/promotion-recovery.ts` (moves `verifyRecordedStagingPromotionStatusAgainstSnapshot`, `reconcileStagingPromotionWithCanonicalSnapshot`, `recoverPendingPromotionManifestFromSnapshot`, and shared `buildExpectedOpSpecsForPayload`).
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Keep all new planner/verifier/execution helpers inside `src/application/staging-promotion.ts` (as proposed in `CS-W1`). Rejected because `CS-A1a` proved that adding helpers inside a 4,974-line file increases analyzed LoC (`4,259 -> 4,600`) and lowers CodeScene file health (`1.55 -> 1.11`).
  - *Alternative B (Selected):* Deduplicate verbatim logic first, then extract cohesive internal sibling modules under `src/application/staging-promotion/` re-exported by `src/application/staging-promotion.ts`.
- **Invariants & Contracts That Must Not Change:**
  - Exact `StagingPromotionPlan` JSON serialization, `planDigest` SHA-256 input fields, `ChangePayload` op order, `StagingPromotionReceipt` / `StagingPendingPromotionManifest` shapes, and all fail-closed error strings (`SYN-F04`, `SYN-F20`, `SYN-F25`, `A4` revoked assertion rejection).
- **Blast Radius & Test Coverage:**
  - Public exports of `src/application/staging-promotion.ts` remain 100% unchanged.
  - Covered by `tests/unit/staging-promotion.test.ts` (`65/65` tests) and `tests/unit/tf-harden-01-a-to-f.test.ts` (`19/19` tests).
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Reduces `src/application/staging-promotion.ts` from `4,974` physical lines to `~1,400` physical lines (`<1,250` analyzed LoC), eliminates `130+` lines of verbatim duplication, and brings every function across the facade and sub-modules to `cc <= 20`.

---

### `STUDIO-RF-002`: Shared Terminology Review Canonical Planner Decomposition & 5-Field Proposal Unification (`F09`, `F10`)
- **Priority & Wave:** Priority 2 — **Wave 1B**
- **Target Files:** `F09` (`src/application/shared-terminology-review.ts`, `2,537` physical lines, CodeScene score `1`) and `F10` (`src/application/staging-ai-review.ts`, `1,719` physical lines, CodeScene score `2`)
- **Problem Statement & Source Evidence:**
  1. In `F09`, `planSharedReviewCanonicalApplication` (`F09:1483–2305`, `823` lines, `cc=185`) interleaves target eligibility filtering, approved-field extraction, concept creation (`create-concept`) vs existing concept modification (`modify-concept`), homonym/duplicate preflight checks, assertion construction, and `<=250`-op batch partitioning inside one 823-line function.
  2. In `F09`, `buildDefaultFieldProposalsForDiscoverGroup` (`F09:366–861`, `496` lines, `cc=129`) defines a `287`-line inner closure (`makeProposal` at `F09:444–731`) that evaluates per-field proposals.
  3. In `F10`, `buildSharedReviewEvaluationsFromStagingReview` (`F10:1062–1520`, `459` lines, `cc=124`) re-implements the same 5-field proposal evaluation pipeline (`en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`) with the same `detectPromptInjectionAttempt`, `verifyProtectedScientificNotation`, and status transitions (`assessment-only`, `fill-missing`, `conflict-flagged`, `abstained`, `omitted-by-provider`).
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Protected scientific notation verification, prompt-injection rejection, explicit per-field human decision states, and `<=250` op canonical batching.
  - *Accidental:* An `823`-line (`cc=185`) canonical planner function and two parallel `450+`-line field-proposal builders in `F09` and `F10`.
- **Concrete Refactoring Design:**
  1. **Extract a shared pure per-field proposal evaluator (`evaluateCoreTerminologyFieldProposal`)** in `src/application/shared-review/field-proposal-evaluator.ts` (consumed by both `F09:buildDefaultFieldProposalsForDiscoverGroup` and `F10:buildSharedReviewEvaluationsFromStagingReview`) that handles the 5 shared fields (`en-expression`, `tr-expression`, `abbreviation`, `subject-field`, `definition`), while keeping Discover's 6th field (`concept-link`) and decision-memory advisory in `F09` and Staging's `omittedCompatibleFields` / `rowBaselineDigest` handling in `F10`.
  2. **Decompose `planSharedReviewCanonicalApplication` (`F09:1483–2305`) into focused pure stages** in `src/application/shared-review/canonical-application-planner.ts` (re-exported by `F09`):
     - `extractApprovedFieldActionsForEvaluation` (validates human target/field decisions, notation safety, and baseline freshness),
     - `planCreateConceptOpsFromEvaluation` (builds `createConcept` + preferred/synonym/abbreviation `createExpression` + `assertExpression` + `createConceptRelation` ops with duplicate preflight),
     - `planModifyConceptOpsFromEvaluation` (builds `updateConcept`, `createExpression`, `updateExpression`, `assertExpression`, `createConceptRelation` ops against existing concept),
     - `partitionPlannedGroupsIntoCanonicalBatches` (enforces `MAX_CANONICAL_OPS_PER_BATCH = 250` and constructs `SharedReviewBatchGroup` records).
  3. **Decompose `reconcileSharedReviewBatchAgainstSnapshot` (`F09:2307–2537`, `cc=62 -> <=15`)** into per-op snapshot match predicates (`isPlannedCanonicalOpPresentInSnapshot`).
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Unify `buildDefaultFieldProposalsForDiscoverGroup` and `buildSharedReviewEvaluationsFromStagingReview` into a single function taking a union of Discover and Staging inputs. Rejected because Discover groups have occurrence evidence and `concept-link` proposals, whereas Staged rows have `partitionStagingFieldsAfterLocalReconciliation` and `omittedCompatibleFields`.
  - *Alternative B (Selected):* Share the pure single-field evaluator (`evaluateCoreTerminologyFieldProposal`) while keeping Discover and Staging target orchestration separate.
- **Invariants & Contracts That Must Not Change:**
  - G05 rejected-abbreviation exclusion (`decision === 'rejected'` never promotes an abbreviation), `verifyProtectedScientificNotation` fail-closed blocking, `<=250` ops per batch, and exact `SharedReviewCanonicalPlanResult` shape.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/shared-terminology-review.test.ts`, `tests/unit/staging-ai-review.test.ts`, `tests/unit/saved-lexicon-review.test.ts`, and `tests/unit/tf-harden-01-a-to-f.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Reduces `F09` from `2,537` physical lines (`score=1`) to `~1,200` lines (`cc <= 20` on all functions) and removes `~180` lines of duplicated field-proposal branching from `F10` (`score=2 -> >=4`).

---

### `STUDIO-RF-003`: Staging Collections Store Allowlist Decomposition & Dual-Store Precheck Unification (`F03`)
- **Priority & Wave:** Priority 3 — **Wave 2**
- **Target File:** `F03` (`src/adapters/storage/staging-collections-store.ts`, `3,429` physical lines, CodeScene score `1`)
- **Problem Statement & Source Evidence:**
  1. `validateAndBuildAllowlistedCollection` (`F03:1014–1647`, `634` lines, `cc=162`) validates collection metadata, row arrays, `promotionReceipts` (`@1174–1367`), and `pendingPromotionManifest` (`@1369–1620`) in one giant function.
  2. Inside `validateAndBuildAllowlistedCollection`, `validateIdList` (`F03:1247–1257`) and `validateManifestIdList` (`F03:1420–1430`) are 100% identical inline closures, and the `expectedOps` allowlist loop (`@1260–1360` vs `@1435–1535`) is duplicated between `promotionReceipts` and `pendingPromotionManifest`!
  3. `DexieStagingCollectionsStore` (`F03:1956–2955`) and `InMemoryStagingCollectionsStore` (`F03:2957–3422`) duplicate collection/row validation and promotion-state transition prechecks across `createCollection`, `updateRowDecision`, `recordPendingPromotionManifest`, `finalizePromotionCommit`, and `importRecoveryBundle`.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Strict allowlisted schema enforcement (`ALLOWED_COLLECTION_KEYS`, `ALLOWED_ROW_KEYS`, `ALLOWED_PROMOTION_RECEIPT_KEYS`, `ALLOWED_PENDING_MANIFEST_KEYS`) and SHA-256 collection integrity verification.
  - *Accidental:* Duplicated `expectedOps` and ID-list validators inside a `634`-line function (`cc=162`), plus duplicated pre-transaction state transition logic between `Dexie` and `InMemory` store implementations.
- **Concrete Refactoring Design:**
  1. **Deduplicate `expectedOps` and ID-list allowlist validation:** Extract `validateAllowlistedIdList`, `validateAllowlistedExpectedOpSpec`, `validateAndBuildAllowlistedPromotionReceipt`, and `validateAndBuildAllowlistedPendingManifest` into `src/adapters/storage/staging-collections-allowlist.ts` (re-exported by `F03`), reducing `validateAndBuildAllowlistedCollection` from `634` lines (`cc=162`) to `~110` lines (`cc <= 18`).
  2. **Unify pure collection mutation transitions shared by `Dexie` and `InMemory` stores:** Extract pure state-transition builders (`prepareRowDecisionUpdate`, `preparePendingManifestAttachment`, `preparePromotionReceiptFinalization`) so both `DexieStagingCollectionsStore` and `InMemoryStagingCollectionsStore` run the exact same validation and collection-digest computation before committing to their respective backing stores.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Replace `InMemoryStagingCollectionsStore` with `fake-indexeddb` in unit tests. Rejected because `InMemoryStagingCollectionsStore` is also the runtime fallback when browser IndexedDB is blocked or unavailable.
  - *Alternative B (Selected):* Extract shared pure allowlist validators and pure mutation-preparation functions used by both `DexieStagingCollectionsStore` and `InMemoryStagingCollectionsStore`.
- **Invariants & Contracts That Must Not Change:**
  - `termforge-staging-v1` IndexedDB schema, all `ALLOWED_*_KEYS` sets, `verifyCollectionIntegrityAsync` SHA-256 canonicalization, and `parseAndValidateStagingRecoveryBundle` fail-closed rejections.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/staging-collections-store.test.ts` and `tests/unit/staging-promotion.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Eliminates `200+` lines of duplicated receipt/manifest validation and cuts `F03` from `3,429` physical lines (`score=1`) to `~1,850` lines with `cc <= 20` across all validators.

---

### `STUDIO-RF-004`: Review Inbox Store Dual-Implementation Deduplication & Projection Decomposition (`F02`, `F08`)
- **Priority & Wave:** Priority 4 — **Wave 2**
- **Target Files:** `F02` (`src/adapters/storage/review-inbox-store.ts`, `1,790` physical lines, CodeScene score `1`) and `F08` (`src/application/review-inbox.ts`, `1,120` physical lines, CodeScene score `3`)
- **Problem Statement & Source Evidence:**
  1. In `F02`, `InMemoryReviewInboxStore.writeReceiptsAndProposals` (`F02:962–1104`) and `DexieReviewInboxStore.writeReceiptsAndProposals` (`F02:1438–1622`) duplicate the entire 140-line validation, generation-mismatch check, receipt reconciliation, and quota enforcement (`MAX_PERSISTED_RECEIPTS = 500`, `MAX_PERSISTED_PENDING_PROPOSALS = 200`) pipeline—and have already drifted in error messages (`F02:1029` vs `F02:1532`).
  2. Similarly, `InMemoryReviewInboxStore.commitEvaluationStatusUpdate` (`F02:1106–1170`) and `DexieReviewInboxStore.commitEvaluationStatusUpdate` (`F02:1624–1720`) duplicate the status-transition validation and receipt update logic.
  3. `F02` maintains parallel build-validators (`validateAndBuildPersistedSavedEvaluation@275–529`, `cc=88`; `buildAllowlistedReceipt@531–619`) alongside boolean read-validators (`isReceiptValid@673–745`, `isPendingRowValid@747–819`) that check the exact same fields twice.
  4. In `F08`, `projectSharedReviewInbox` (`F08:758–1058`, `301` lines, `cc=88`) interleaves receipt indexing, Discover-run vs Saved-Lexicon target lookup, stale/superseded classification, and summary counting in one function.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Strict separation of durable `saved-lexicon` proposals from RAM-only `discover-run` proposals, generation fencing, and `500`/`200` quota limits.
  - *Accidental:* Maintaining two copy-pasted transaction preparation pipelines in `InMemory` and `Dexie` stores and two parallel sets of schema validators in `F02`.
- **Concrete Refactoring Design:**
  1. **Unify `F02` schema validators:** Decompose `validateAndBuildPersistedSavedEvaluation` (`cc=88 -> <=15`) into per-section validators (`validateAllowlistedFieldProposal`, `validateAllowlistedCanonicalBatchGroup`) and derive `isReceiptValid` / `isPendingRowValid` directly from the allowlist validators so schema rules exist in one place.
  2. **Extract pure store transaction planners in `F02`:** Create `prepareReviewInboxWriteSet` and `prepareEvaluationStatusCommit` that compute the validated, quota-checked next state from current `(meta, receipts, proposals)`, called identically by `InMemoryReviewInboxStore` and `DexieReviewInboxStore` (inside `this.db.transaction('rw', ...)`).
  3. **Decompose `projectSharedReviewInbox` (`F08:758–1058`, `cc=88 -> <=15`):** Extract `projectDiscoverInboxEvaluationItem`, `projectSavedLexiconInboxEvaluationItem`, and `projectOrphanedReceiptInboxItem`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Keep separate validation inside `InMemory` and `Dexie` stores and only sync error strings. Rejected because 200+ lines of duplicated transaction preparation will continue to drift and depress `F02` file health (`score=1`).
  - *Alternative B (Selected):* Pure state-transition planners shared by both store classes + unified allowlist validators.
- **Invariants & Contracts That Must Not Change:**
  - `termforge-review-inbox-v1` table layout, `sourceKind === 'saved-lexicon'` durable-only enforcement, quota bounds (`500`/`200`), and atomic rollback on invalid batch items.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/review-inbox-store.test.ts` and `tests/unit/review-inbox.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Removes `~280` lines of duplicated validation/transaction code in `F02` (lifting `F02` from `score=1` to `>=4`) and reduces `projectSharedReviewInbox` in `F08` from `cc=88` to `cc <= 15`.

---

### `STUDIO-RF-005`: AI Review Response Grounding & Staging Reconciliation Decomposition (`F04`, `F10`, `F12`)
- **Priority & Wave:** Priority 5 — **Wave 3**
- **Target Files:** `F04` (`src/application/discover-ai-review.ts`, `1,934` lines, score `3`), `F10` (`src/application/staging-ai-review.ts`, `1,719` lines, score `2`), and `F12` (`src/application/staging-reconciliation.ts`, `1,559` lines, score `3`)
- **Problem Statement & Source Evidence:**
  1. In `F04`, `validateAndGroundDiscoverAiReviewResponse` (`F04:1486–1899`, `414` lines, `cc=126`) and `retrieveRelevantLexiconContextForGroupsWithSummary` (`F04:488–820`, `333` lines, `cc=74`) are monolithic loops mixing JSON envelope validation, inventory grounding, scientific notation verification, and coverage tallying.
  2. In `F10`, `validateAndGroundStagingAiReviewResponse` (`F10:862–1060`, `199` lines, `cc=58`) and `buildStagingAiReviewPacketPlan` (`F10:595–855`, `261` lines, `cc=54`) contain deeply nested packet-splitting and item-grounding loops.
  3. In `F12`, `reconcileStagingCollection` (`F12:605–1284`, `680` lines, `cc=125`) evaluates 9 row classification branches (`invalid-or-incomplete`, `merged-redirect`, `archived-match`, `homonym-conflict`, `exact-match`, `enrichment-candidate`, `expression-match`, `novel-candidate`, etc.), field-diff construction, and recommendation synthesis in one 680-line loop.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Strict fail-closed grounding against exact packet target IDs and deterministic 9-way staging reconciliation against `LibrarySnapshot`.
  - *Accidental:* Inlining every per-item grounding check and every reconciliation classification branch inside a single top-level loop.
- **Concrete Refactoring Design:**
  1. **In `F04`:** Decompose `validateAndGroundDiscoverAiReviewResponse` (`cc=126 -> <=18`) into `parseDiscoverAiJsonEnvelope`, `groundSingleDiscoverReviewItem`, and `verifyGroundedItemNotationAndLinks`. Decompose `retrieveRelevantLexiconContextForGroupsWithSummary` into `scoreLexiconContextForSingleGroup` and `selectTopBoundedLexiconConcepts`.
  2. **In `F10`:** Decompose `validateAndGroundStagingAiReviewResponse` (`cc=58 -> <=15`) into `groundSingleStagingReviewItem` and `buildOmittedStagingTargetEvaluations`.
  3. **In `F12`:** Decompose `reconcileStagingCollection` (`680` lines, `cc=125 -> <=18`) by extracting `classifyStagedRowAgainstConceptIndex`, `resolveExplicitTargetConceptReconciliation`, `resolveSurfaceMatchedReconciliation`, and `deriveReconciledRowRecommendation`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Merge `validateAndGroundDiscoverAiReviewResponse` (`F04`) and `validateAndGroundStagingAiReviewResponse` (`F10`) into a generic schema validator. Rejected because Discover grounds against `occurrenceIds` and `allowedConceptIds`, whereas Staging grounds against `rowId`, `rowBaselineDigest`, and `requestedFields`.
  - *Alternative B (Selected):* Keep Discover and Staging response schemas distinct while decomposing each into focused single-item grounding helpers.
- **Invariants & Contracts That Must Not Change:**
  - Fail-closed rejection of unknown `groupKey`/`rowId`/hallucinated `conceptId`s, exact packet digest computation, and all 9 staging reconciliation statuses.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/discover-ai-review.test.ts`, `tests/unit/staging-ai-review.test.ts`, and `tests/unit/staging-reconciliation.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Lifts `F04`, `F10`, and `F12` from CodeScene scores `2–3` to `>=5` by eliminating all `cc > 50` functions.

---

### `STUDIO-RF-006`: Deterministic Writing QA Bidirectional & Stage Decomposition (`F13`, `F14`)
- **Priority & Wave:** Priority 6 — **Wave 3**
- **Target Files:** `F13` (`src/application/writing-qa-bilingual.ts`, `1,322` physical lines, CodeScene score `3`) and `F14` (`src/application/writing-qa-editorial.ts`, `761` physical lines, CodeScene score `3`)
- **Problem Statement & Source Evidence:**
  1. In `F13`, `runBilingualConsistencyQaCheck` (`F13:332–1322`, `991` lines, `cc=164`) is a single 991-line function containing:
     - duplicated Turkish morphological & case-insensitive matching for `targetLanguage === 'tr'` (`F13:564–615`) and `sourceLanguage === 'tr'` (`F13:617–654`),
     - duplicated placeholder multiset diffing for source->target (`F13:1008–1040`) and target->source (`F13:1042–1075`), and
     - duplicated numeric token multiset diffing for source->target (`F13:1098–1177`) and target->source (`F13:1179–1213`).
  2. In `F14`, `runEditorialAndPhraseQaCheck` (`F14:392–761`, `370` lines, `cc=75`) combines canonical termbase consistency scanning, editorial rule (`avoid-form` / `preferred-form` / `section-restriction`) scanning, and phrasebank pattern scanning in one function.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Turkish morphological suffix awareness, locale-aware numeric comparison (`1,250.5` vs `1.250,5`), and protected canonical term exemptions.
  - *Accidental:* Writing three bidirectional checks as copy-pasted source->target and target->source blocks inside a single `991`-line function (`cc=164`).
- **Concrete Refactoring Design:**
  1. **In `F13`:** Extract directional/symmetric check helpers from `runBilingualConsistencyQaCheck`:
     - `matchSegmentTermsWithTurkishMorphology(text, language, terms, morphAnalyzer)` (replaces both `@564–615` and `@617–654`),
     - `checkSegmentTerminologyParity`,
     - `checkSegmentAbbreviationDiscipline`,
     - `checkBidirectionalPlaceholderParity` (parameterized directional diff replacing `@1008–1075`),
     - `checkBidirectionalNumericParity` (parameterized directional diff replacing `@1098–1213`).
  2. **In `F14`:** Decompose `runEditorialAndPhraseQaCheck` (`cc=75 -> <=15`) into `evaluateSegmentTermbaseConsistency`, `evaluateSegmentEditorialRules`, and `evaluateSegmentPhrasebankCoverage`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Combine `writing-qa-bilingual.ts` and `writing-qa-editorial.ts` into a single QA engine. Rejected because single-document editorial QA and bilingual segment-pair QA have distinct input contracts and finding schemas.
  - *Alternative B (Selected):* Parameterize the bidirectional multiset diffs inside `F13` and extract per-check stage functions inside `F13` and `F14`.
- **Invariants & Contracts That Must Not Change:**
  - Exact `QaFinding` keys, span offsets, severity classifications, and deterministic sorting order.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/writing-qa-bilingual.test.ts` and `tests/unit/writing-qa-editorial.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Reduces `runBilingualConsistencyQaCheck` from `991` lines (`cc=164`) to a `~95`-line orchestrator (`cc <= 12`), eliminates `~140` lines of mirror-image duplication, and lifts `F13` and `F14` from score `3` to `>=6`.

---

### `STUDIO-RF-007`: Local Model & Semantic Retrieval Pipeline Decomposition (`F06`, `F07`, `F29`, `F30`, `F32`)
- **Priority & Wave:** Priority 7 — **Wave 4**
- **Target Files:** `F06` (`src/application/hybrid-retrieval.ts`, `1,545` lines, score `3`), `F07` (`src/application/phrasebank-discovery.ts`, `1,188` lines, score `3`), `F29` (`src/features/local-model/local-model-installer.ts`, `1,451` lines, score `3`), `F30` (`src/features/local-model/transformers-embeddinggemma2.ts`, `1,752` lines, score `2`), and `F32` (`src/features/semantic-index/semantic-index-coordinator.ts`, `2,187` lines, score `3`)
- **Problem Statement & Source Evidence:**
  1. In `F06`, `retrieveHybridMatches` (`F06:1101–1545`, `445` lines, `cc=106`) combines dense scope/query validation, candidate coverage counting, exact-tier matching, lexical similarity scoring, dense cosine similarity scoring, RRF fusion, and concept deduplication in one function.
  2. In `F07`, `retrievePhrasebankContextualMatches` (`F07:648–913`, `266` lines, `cc=62`) repeats the dense coverage & RRF fusion loop for Phrasebank phrases and rules.
  3. In `F29`, `LocalModelInstallationController` repeats 7-asset SHA-256 manifest verification across `verifyCachedInstallation` (`@507–656`), `probeAndReuseLoopbackDirectory` (`@743–939`), and `startInstall` (`@991–1315`).
  4. In `F30`, `LocalModelInferenceController.initializeRuntime` (`@895–1236`, `342` lines, `cc=68`) and `embedBatch` (`@1282–1585`, `304` lines, `cc=64`) inline custom offline `env.fetch` interception, ONNX pipeline loading, and tensor L2 normalization.
  5. In `F32`, `SemanticIndexCoordinator.reconcileAndSchedule` (`@840–1385`, `546` lines, `cc=118`) and `runWorkerLoop` (`@1387–1785`, `399` lines, `cc=84`) inline per-partition reconciliation for Lexicon (`retrieval-document` + `sts-similarity`), Phrasebank (`retrieval-document`), and Discover RAM groups.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Task-pair compatibility rules (`RETRIEVAL_QUERY -> RETRIEVAL_DOCUMENT`, `STS_SIMILARITY -> STS_SIMILARITY`), offline asset SHA-256 verification, and strict separation of derived cache (Lexicon/Phrasebank) from RAM-only vectors (Discover/queries).
  - *Accidental:* Monolithic 300–550 line methods that repeat partition reconciliation or asset verification inline.
- **Concrete Refactoring Design:**
  1. **In `F06` & `F07`:** Extract `auditDenseCandidateCoverage`, `scoreLexicalCandidates`, `scoreDenseCompatibleCandidates`, and `fuseRankedRetrievalListsRrf` inside `F06`, and reuse the pure RRF rank-fusion helper in `F07`.
  2. **In `F29`:** Extract `verifyCompleteModelAssetSet(assetLoader)` shared across cache verification, loopback directory probing, and post-download verification.
  3. **In `F30`:** Extract `createVerifiedLocalAssetFetchInterceptor` and `extractAndNormalizePoolingTensor` from `initializeRuntime` and `embedBatch`.
  4. **In `F32`:** Decompose `reconcileAndSchedule` (`cc=118 -> <=18`) into `reconcileLexiconDocumentPartition`, `reconcileLexiconStsPartition`, `reconcilePhrasebankDocumentPartition`, and `reconcileDiscoverEphemeralRamPartition`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Merge `SemanticIndexCoordinator` (`F32`) and `ScopedSemanticEmbeddingIndex` (`F06`). Rejected because `F06` is a pure synchronous in-memory index in `src/application/`, whereas `F32` is an async browser scheduler/cache coordinator in `src/features/`.
  - *Alternative B (Selected):* Preserve the `application` vs `features` boundary and decompose the oversized methods in each module.
- **Invariants & Contracts That Must Not Change:**
  - Zero network downloads during tests or without explicit user consent, `env.allowRemoteModels = false`, RAM-only Discover/query embeddings, and exact RRF scores (`K=60`).
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/hybrid-retrieval.test.ts`, `tests/unit/phrasebank-discovery.test.ts`, `tests/unit/local-model-installer.test.ts`, `tests/unit/transformers-embeddinggemma2.test.ts`, and `tests/unit/semantic-index-coordinator.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Lifts `F30` from score `2` to `>=5` and `F06`, `F07`, `F29`, `F32` from score `3` to `>=5`.

---

### `STUDIO-RF-008`: Shared AI Provider Capability/Consent & Explicit Local Semantic Query Hooks (`F20`, `F22`, `F24`, `F27`, `F28`, `F31`, `F34`)
- **Priority & Wave:** Priority 8 — **Wave 4**
- **Target Files:** `F20` (`StagingPromotionAndAiPanel.tsx`), `F22` (`AiReviewPanel.tsx`), `F28` (`SavedLexiconAiReviewPanel.tsx`), plus `F24` (`DiscoverInspector.tsx`), `F27` (`LibraryWorkspace.tsx`), `F31` (`PhrasebankWorkspace.tsx`), `F34` (`ContextualLlmAdvisoryPanel.tsx`)
- **Problem Statement & Source Evidence:**
  1. `F20:298–360` and `F28:406–465` contain **line-for-line identical** `60`-line `providerCapability` `useMemo` blocks (and `F22:605–650` computes the same capability state via `ai-review-panel-helpers.ts`).
  2. `F20:612–673`, `F22:1063–1142`, and `F28:659–720` duplicate the `activeConsentContext` / `activeConsentKey` binding (`planDigest` + provider + ChatGPT connection mode + accountRef/credentialEpoch + modelId + sessionEpoch) and `userConsented` setter.
  3. `F24:140–253`, `F27:405–525`, `F31:444–615`, and `F34:268–438` each implement ~115 lines of nearly identical `AbortController` + `requestIdRef` + `liveIdentityRef` + freshness-checked `embedFocusedQuery` state management for explicit user-triggered local semantic queries.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Fail-closed consent invalidation when any payload digest, credential epoch, or model parameter changes; fail-closed cancellation of in-flight local query embeddings when target/query/index identity changes.
  - *Accidental:* Copy-pasting the 120-line provider capability + consent hook across 3 AI review panels and the 115-line local query embedding hook across 4 retrieval surfaces.
- **Concrete Refactoring Design:**
  1. **Promote `resolveAiProviderCapability` and `useAiPlanConsentBinding`** into `src/features/ai-session/ai-provider-capability.ts` and consume them across `F20`, `F22`, and `F28`—while keeping each panel's target scoping, response grounding, and persistence destination (`F22` RAM inbox, `F28` durable inbox, `F20` RAM staging state) completely separate.
  2. **Extract `useExplicitLocalSemanticQuery<TIdentity>`** in `src/features/semantic-index/use-explicit-local-semantic-query.ts` encapsulating `AbortController`, `requestIdRef`, `liveIdentityRef`, automatic reset on identity change, and freshness-checked `embedFocusedQuery`, and consume it in `F24`, `F27`, `F31`, and `F34`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Merge `F20`, `F22`, and `F28` into a single `UnifiedAiReviewPanel.tsx`. Rejected because their persistence boundaries (`discover-run` RAM vs `saved-lexicon` IndexedDB vs `staging` RAM) are security/privacy invariants that must never be conflated.
  - *Alternative B (Selected):* Share only the pure capability/consent hook and the explicit local query embedding hook.
- **Invariants & Contracts That Must Not Change:**
  - Exact consent key format, immediate consent revocation on digest/provider/account/epoch change, and immediate abort/clear of ephemeral query vectors on context change.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/ai-review-controller.test.ts`, `tests/unit/discover-ai-review.test.ts`, `tests/unit/saved-lexicon-review.test.ts`, `tests/unit/staging-ai-review.test.ts`, and E2E suites `g01`–`g05`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Removes `~360` lines of duplicated hook plumbing across `F20`, `F22`, `F28` and `~300` lines across `F24`, `F27`, `F31`, `F34`.

---

### `STUDIO-RF-009`: Pre-Commit Backup & Multi-Batch Controller Decomposition (`F15`, `F17`)
- **Priority & Wave:** Priority 9 — **Wave 4**
- **Target Files:** `F15` (`src/features/enrichment/enrichment-controller.ts`, `1,016` lines, score `3`) and `F17` (`src/features/exchange/data-operations-controller.ts`, `1,537` lines, score `2`)
- **Problem Statement & Source Evidence:**
  1. In `F17`, `DataOperationsSessionController.approveAndApply` (`F17:1129–1537`, `409` lines, `cc=92`) and `uploadIntakeFile` (`F17:571–912`, `342` lines, `cc=78`) are oversized methods mixing file format parsing, preview classification, pre-commit backup gating, live revision drift detection, and sequential multi-batch progression.
  2. Both `F15` (`offerPreCommitBackup@702–768`, `approveAndApplyCommit@782–1015`) and `F17` (`offerPreCommitBackup@998–1127`, `approveAndApply@1129–1537`) implement the same two-step pre-commit backup offer (`generateVerifiedBackupBundle`) + `verifyLiveDispatchGate` preflight before entering `RevisionReconciliationController.runCommit`.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Mandatory pre-commit backup offer, `verifyLiveDispatchGate`, single-writer commit lock, and sequential `<=250` op batch progression with drift detection.
  - *Accidental:* 340–410 line controller methods that inline format intake, backup preparation, and post-batch slot advancement.
- **Concrete Refactoring Design:**
  1. **Extract a shared pure helper `generatePreCommitBackupOffer(snapshot, repo)`** used by both `F15` and `F17`.
  2. **Decompose `F17:uploadIntakeFile` (`cc=78 -> <=15`)** into format-specific intake handlers (`intakePortableJsonBundle`, `intakeTbxPackage`, `intakeGeneratedSyntheticCsvTsv`).
  3. **Decompose `F17:approveAndApply` (`cc=92 -> <=18`)** into `verifyDataOpCommitPreconditions`, `verifyUncommittedBatchClassificationParity`, and `advanceOrCompleteMultiBatchSequence`.
  4. **Decompose `F15:buildBatchProposal` (`@470–693`, `cc=52 -> <=15`)** into per-entry enrichment op builders (`buildEnrichmentOpsForConceptEntry`).
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Merge `EnrichmentSessionController` and `DataOperationsSessionController` into a base class. Rejected because `F15` manages per-concept gap drafts (`<=50` concepts) whereas `F17` manages multi-format exchange bundles and sequential multi-batch queues.
  - *Alternative B (Selected):* Extract shared pure backup-offer helpers and decompose `F17` and `F15` methods into focused private helpers.
- **Invariants & Contracts That Must Not Change:**
  - `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`, `combinedCrossStoreDestructiveRestoreEnabled = false`, `<=250` ops per batch, and fail-closed drift cancellation between multi-batch slots.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/enrichment-controller.test.ts` and `tests/unit/data-operations-controller.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Lifts `F17` from score `2` to `>=5` and `F15` from score `3` to `>=5`.

---

### `STUDIO-RF-010`: Bounded UI Section & Sub-Hook Modularization for Large Workspaces (`F16`, `F19`, `F25`, `F26`, `F31`)
- **Priority & Wave:** Priority 10 — **Wave 5** (Follows domain/adapter/controller waves)
- **Target Files:** `F19` (`StagingCollectionsWorkspace.tsx`, `4,021` lines, score `2`), `F25` (`ExtractionWorkspace.tsx`, `2,638` lines, score `4.23`), `F31` (`PhrasebankWorkspace.tsx`, `1,872` lines, score `3`), `F16` (`EnrichmentWorkspace.tsx`, `1,581` lines, score `3`), and `F26` (`GlobalSearchProvider.tsx`, `910` lines, score `3`)
- **Problem Statement & Source Evidence:**
  1. `F19` (`StagingCollectionsWorkspace.tsx`) is a `4,021`-line component rendering the intake wizard modal, collection selector strip, filter/reconciliation toolbar, paginated staged-row table, 5-layer decision inspector, portable recovery bundle modal, and promotion modal in one function.
  2. `F25` (`ExtractionWorkspace.tsx`, `2,638` lines) repeats run/session reset boilerplate across `handleSourceTextChange`, `clearActiveRunForPolicyChange`, `handleFileChange`, `handleAnalyze`, and `handleClearSession` (`@393–711`) and renders source setup, reading view, candidate table, curation cart, and retention drawer inline.
  3. `F31` (`PhrasebankWorkspace.tsx`, `1,872` lines) renders 4 distinct tabs (Phrases, Editorial Profiles & Rules, N-Gram Demo, Portable & Durable Storage) in one component.
  4. `F16` (`EnrichmentWorkspace.tsx`, `1,581` lines) renders gap queue, inline field form, AI drawer, and pre-commit backup modal in one component.
  5. `F26` (`GlobalSearchProvider.tsx`, `910` lines) combines canonical/session source subscriptions, debounced semantic embedding, unsaved-navigation confirmation modal, and command palette dialog in one file.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Parent workspace ownership of canonical snapshot state, revision subscriptions, and focus-intent routing.
  - *Accidental:* Co-locating 1,500–3,800 lines of JSX sub-sections and modal markup inside the root workspace component file (the exact pattern successfully resolved for `AiReviewPanel.tsx` in `M01–M06`).
- **Concrete Refactoring Design:**
  - Apply the proven `M01–M06` modularization pattern (parent retains authoritative state ownership; pure view-model projections move to `*-helpers.ts`; cohesive presentational sub-panels move to `*-Sections.tsx`):
    1. **`F19` (`StagingCollectionsWorkspace.tsx`):** Extract `StagingIntakeModalSection`, `StagingFiveLayerInspectorSection`, and `StagingRecoveryBundleModalSection` into `src/features/exchange/StagingWorkspaceSections.tsx`.
    2. **`F25` (`ExtractionWorkspace.tsx`):** Unify the 5 repeated session-reset paths through `clearActiveRunForPolicyChange`, and extract `DiscoverSourceSetupSection` and `DiscoverRetentionAndCartSection`.
    3. **`F31` (`PhrasebankWorkspace.tsx`):** Extract `PhrasebankEditorialTabSection`, `PhrasebankNgramDemoSection`, and `PhrasebankStorageSection`.
    4. **`F16` (`EnrichmentWorkspace.tsx`):** Extract `EnrichmentQueueTableSection` and `EnrichmentPreCommitModalSection`.
    5. **`F26` (`GlobalSearchProvider.tsx`):** Extract the presentational command-palette dialog and unsaved-navigation confirmation modal into `GlobalSearchDialogs.tsx`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Move workspace state into global Redux/Zustand stores. Rejected because no new dependencies are permitted and parent state ownership with explicit props is simpler and safer.
  - *Alternative B (Selected):* Extract stateless presentational `*Sections.tsx` components with explicit props while keeping state ownership in the workspace parent.
- **Invariants & Contracts That Must Not Change:**
  - All `data-testid` attributes, ARIA roles/labels, keyboard shortcuts (`Cmd/Ctrl+K`, Escape, tab focus restoration), and unsaved-navigation guard behavior.
- **Blast Radius & Test Coverage:**
  - Covered by the full 123-test Chromium E2E suite and workspace unit tests.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Cuts `F19` from `4,021` lines (`score=2`) to `<1,600` lines (`score >= 5`), and lifts `F16`, `F25`, `F26`, `F31` to `score >= 5`.

---

### `STUDIO-RF-011`: Markdown Inline Exclusion Scanner Decomposition (`F01`)
- **Priority & Wave:** Priority 11 — **Wave 4**
- **Target File:** `F01` (`src/adapters/documents/markdown.ts`, `602` physical lines, CodeScene score `3`)
- **Problem Statement & Source Evidence:**
  - `scanInlineExclusions` (`F01:112–416`, `305` lines, `cc=88`) is a single character-by-character `while (i < end)` loop containing 7 deeply nested inline scanner branches: backslash escapes (`@133`), backtick code spans (`@140`), display/inline math `$...$` / `$$...$$` (`@169`), Pandoc citations `[@...]` (`@237`), bounded LaTeX commands (`@269`), autolinks `<...>` (`@316`), and inline links/images `[...](...)` (`@334`).
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Exact 1:1 UTF-16 offset preservation and conservative unclosed-delimiter fallback.
  - *Accidental:* Inlining all 7 delimiter scanners inside a single 305-line loop (`cc=88`).
- **Concrete Refactoring Design:**
  - Extract 5 pure index-advancing scanner helpers (`tryScanCodeSpan`, `tryScanMathSpan`, `tryScanPandocCitationSpan`, `tryScanLatexCommandSpan`, `tryScanInlineLinkOrAutolink`) that take `(text, pos, end)` and return `{ nextIndex: number; exclusion?: ExcludedSpan } | null`.
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Replace the hand-written scanner with a third-party Markdown AST parser. Rejected because external parsers do not guarantee exact 1:1 UTF-16 offset parity across academic extensions and no new dependencies are permitted.
  - *Alternative B (Selected):* Extract pure index-advancing helpers per delimiter family.
- **Invariants & Contracts That Must Not Change:**
  - Exact 1:1 UTF-16 character offsets (`parsedDoc.text.length === rawText.length`) and exact `ExcludedSpan` boundaries under both `md-conservative-v1` and `md-academic-v1`.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/markdown.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Reduces `scanInlineExclusions` from `305` lines (`cc=88`) to a `~55`-line dispatcher (`cc <= 14`), lifting `F01` from score `3` to `>=6`.

---

### `STUDIO-RF-012`: Loopback SIWC Runtime JSON/SSE Envelope Deduplication (`F36`)
- **Priority & Wave:** Priority 12 — **Wave 3**
- **Target File:** `F36` (`src/server/siwc/siwc-runtime.ts`, `1,135` physical lines, CodeScene score `4`)
- **Problem Statement & Source Evidence:**
  - Inside `invokeSiwcJson` (`F36:610–1088`, `479` lines, `cc=106`):
    1. The `contentType.includes('application/json')` branch (`F36:788–864`) and the `contentType === ''` JSON fallback branch (`F36:899–974`) duplicate **75 lines of JSON envelope parsing verbatim** (`JSON.parse`, `isRecord`, `body.status !== 'completed'` error-code mapping for `context_length_exceeded`, `insufficient_quota`, `rate_limit_exceeded`, and `extractJsonEnvelopeOutputText`).
    2. The `contentType.includes('text/event-stream')` branch (`F36:756–787`) and the `contentType === ''` SSE fallback branch (`F36:882–898`) duplicate SSE completion validation (`parseSseResponseText`, `!parsed.completed`, `!parsed.text.trim()`).
    3. The HTTP error status classification (`!res.ok` at `F36:678–750`) inlines OAuth refresh retry and JSON error-envelope extraction inside `invokeSiwcJson`.
- **Root Cause (Essential vs Accidental):**
  - *Essential:* Fail-closed handling of SSE vs JSON vs empty `content-type` responses from the ChatGPT Codex backend and exact error-code classification.
  - *Accidental:* Copy-pasting the 75-line JSON envelope parser and 30-line SSE parser into both the explicit `content-type` branch and the empty `content-type` fallback branch.
- **Concrete Refactoring Design:**
  - Extract three pure helpers inside `src/server/siwc/siwc-runtime.ts`:
    1. `parseCompletedSiwcJsonEnvelope(rawText, status)` (replaces both `@788–864` and `@899–974`),
    2. `parseCompletedSiwcSseStream(rawText, status)` (replaces both `@756–787` and `@882–898`), and
    3. `classifySiwcHttpErrorResponse(status, errText)` (extracts `@695–750`).
- **Alternatives Considered:**
  - *Alternative A (Rejected):* Unconditionally try SSE then JSON regardless of `content-type`. Rejected because explicit `content-type: text/html` or `text/plain` must still fail closed with `provider-protocol-mismatch` (`@975–988`).
  - *Alternative B (Selected):* Preserve the exact `content-type` dispatch table while calling `parseCompletedSiwcJsonEnvelope` and `parseCompletedSiwcSseStream` from both the explicit and `contentType === ''` branches.
- **Invariants & Contracts That Must Not Change:**
  - Loopback-only guard, `store: false`, 401/403 single refresh-and-retry, and exact `SiwcInvokeResult` error codes.
- **Blast Radius & Test Coverage:**
  - Covered by `tests/unit/siwc-runtime.test.ts`.
- **Expected Effect on Maintainability & CodeScene Signals:**
  - Removes `~110` lines of verbatim duplication inside `invokeSiwcJson`, cuts its cyclomatic complexity from `cc=106` to `cc <= 22`, and lifts `F36` from score `4` to `>=7`.

---

## 6. Independent Execution Recommendation

### 6.1 Recommended Coherent Implementation Waves
Rather than executing the paused `CS-W1` dispatch (which mixed `F09` and `F11` in one commit while restricting both to in-file helper extraction), we recommend **five bounded, domain-coherent waves** with explicit CodeScene verification checkpoints:

| Wave | Scope & Proposals | Target Files | Why This Grouping & Ordering | Verification Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Wave 1A** | **`STUDIO-RF-001`:** Staging Promotion Internal Modularization & Planner/Verifier Deduplication | `F11` (`src/application/staging-promotion.ts` + internal `src/application/staging-promotion/*` modules) | `F11` is the #1 hotspot (`4,974` lines, score `1.11` after `CS-A1a`). Fixing `F11` first via deduplication (`deriveExpectedCreateExprSpecs`, row verifiers, expected-op specs) + internal sub-module extraction directly tests and resolves the `CS-A1a` file-size penalty in isolation. | `staging-promotion.test.ts` (`65/65`), `tf-harden-01-a-to-f.test.ts` (`19/19`), full unit suite (`736/736`), CodeScene delta check confirming `F11` score rises significantly above `1.55`. |
| **Wave 1B** | **`STUDIO-RF-002`:** Shared Terminology Review Canonical Planner Decomposition & 5-Field Proposal Unification | `F09` (`shared-terminology-review.ts`), `F10` (`staging-ai-review.ts`) + internal `src/application/shared-review/*` | Addresses the #2 application hotspot (`F09`, score `1`, `planSharedReviewCanonicalApplication` `cc=185`) and unifies the duplicated 5-field proposal evaluation state machine across `F09` and `F10`. | `shared-terminology-review.test.ts`, `staging-ai-review.test.ts`, `saved-lexicon-review.test.ts`, full unit suite (`736/736`). |
| **Wave 2** | **`STUDIO-RF-003` & `STUDIO-RF-004`:** Durable Storage Adapter Allowlist & Dual-Store (`Dexie`/`InMemory`) Deduplication | `F03` (`staging-collections-store.ts`), `F02` (`review-inbox-store.ts`), `F08` (`review-inbox.ts`) | Eliminates the remaining two `score=1` files in the repository (`F03` and `F02`) by deduplicating `InMemory` vs `Dexie` transaction preparation and decomposing the `cc=162` and `cc=88` allowlist validators. | `staging-collections-store.test.ts`, `review-inbox-store.test.ts`, `review-inbox.test.ts`, full unit suite (`736/736`). |
| **Wave 3** | **`STUDIO-RF-005`, `STUDIO-RF-006`, `STUDIO-RF-012`:** Pure Application Grounding, Reconciliation, Writing QA & SIWC Envelope Cleanup | `F04`, `F10`, `F12`, `F13`, `F14`, `F36` | Pure function decompositions and verbatim branch deduplications (`F13` bidirectional QA checks, `F36` JSON/SSE envelopes, `F04`/`F12` grounding and reconciliation loops) with zero storage or UI changes. | `discover-ai-review.test.ts`, `staging-reconciliation.test.ts`, `writing-qa-*.test.ts`, `siwc-runtime.test.ts`, full unit suite (`736/736`). |
| **Wave 4** | **`STUDIO-RF-007`, `STUDIO-RF-008`, `STUDIO-RF-009`, `STUDIO-RF-011`:** Local Semantic Pipeline, Shared UI Capability/Query Hooks, Mutation Controllers & Markdown Scanner | `F01`, `F06`, `F07`, `F15`, `F17`, `F20`, `F22`, `F24`, `F27`, `F28`, `F29`, `F30`, `F31`, `F32`, `F34` | Extracts shared hooks (`useAiPlanConsentBinding`, `useExplicitLocalSemanticQuery`) and decomposes controller/coordinator methods (`F15`, `F17`, `F29`, `F30`, `F32`) and `F01` scanner helpers before touching large workspace JSX files. | Full unit suite (`736/736`) + targeted E2E (`g01`–`g05`, `fc08a`, `fc08b`, `fc09`). |
| **Wave 5** | **`STUDIO-RF-010`:** Presentational Section Extraction for Large React Workspaces | `F16`, `F19`, `F25`, `F26`, `F31` | Applies the proven `M01–M06` presentational section extraction pattern to `StagingCollectionsWorkspace` (`4,021` lines) and sibling workspaces last, after all underlying domain/controller hooks have stabilized. | Full unit suite (`736/736`), full Chromium E2E suite (`123/123`), `4/4` gate, `2/2` perf. |

### 6.2 Explicit `HOLD / NO-CHANGE` Register (Files That Must Remain Unchanged)
The following **7 files** from the 37-file inventory should be placed in an explicit `NO-CHANGE` or `HOLD` register:

1. **`F33` (`src/features/ui-locale/locale-catalog.ts`, `5,731` lines, CodeScene score `9` / biomarker `9.69`):**
   - **Why Unchanged:** Pure static `EN` and `TR` translation key-value maps plus a 3-line `translate()` function (`cc=1`). Splitting a flat localization catalog across multiple files adds import overhead and weakens single-file key-parity inspection with zero maintainability gain.
2. **`F37` (`tests/e2e/tf-ou01-localization-coverage.spec.ts`, `354` lines, CodeScene score `10.0`):**
   - **Why Unchanged:** Already achieves a perfect `10.0` CodeScene biomarker score.
3. **`F23` (`src/features/extraction/CandidateTable.tsx`, `966` lines, CodeScene score `7`):**
   - **Why Unchanged:** Healthy score `7` component with well-bounded anchored pagination (`resolveAnchoredPage`) and O(C+E) precomputed concept labels.
4. **`F21` (`src/features/extraction/ai-review-controller.ts`, `904` lines, CodeScene score `6.04`):**
   - **Why Unchanged:** Already cleanly separated into pure ledger reducers (`reduceAiReviewLedger`, `summarizeAiReviewLedger`) and `DiscoverAiPlanExecutionController` (`score=6.04`), serving as the shared execution engine for `F22`, `F28`, and `F20`.
5. **`F05` (`src/application/extraction.ts`, `456` lines, CodeScene score `5`):**
   - **Why Unchanged:** Compact, linear S1 extraction orchestrator (`S1CandidateGenerator` + `analyzeText`).
6. **`F18` (`src/features/exchange/DataOperationsPanel.tsx`, `1,072` lines, CodeScene score `5`):**
   - **Why Hold:** Already delegates all state transitions to `DataOperationsSessionController` (`F17`) and scores `5`. Keep `F18` stable while `F17` is refactored in Wave 4.
7. **`F35` (`src/features/writing-qa/WritingQaWorkspace.tsx`, `1,212` lines, CodeScene score `5.00`):**
   - **Why Hold:** Already delegates all state transitions to `WritingQaSessionController` and scores `5.00`.

---

## 7. Six-Cycle Iterative Refinement Challenge Log

| Cycle | Focus & Challenged Assumptions | Concrete Evidence Evaluated | Decisions Changed / Refined in This Report |
| :---: | :--- | :--- | :--- |
| **Cycle 1** | **Ground-Truth Inventory & Metric Separation** | Measured exact physical line counts (`67,385` total physical lines across `F01`–`F37`) vs CodeScene analyzed LoC (`61,996` LoC) and inspected top-level symbols across all 37 files. | Separated physical line counts from CodeScene analyzed LoC in Section 3 so `CS-A1a` and `M01–M06` metrics are never conflated; identified that `F33` (`locale-catalog.ts`, `5,731` lines) is `8.5%` of total physical lines but has `score=9.69` (`cc=1`). |
| **Cycle 2** | **Challenge Assumption A: "Why did `CS-A1a` lower `staging-promotion.ts` file health (`1.55 -> 1.11`)?"** | Inspected `F11:2118–3467` after `CS-A1a`. Found that extracting 18 helpers inside `F11` expanded analyzed LoC (`4,259 -> 4,600`), added `~374` lines of parameter interfaces, left 7 helpers with `cc >= 20`, and missed a `75`-line verbatim duplicate (`buildStagingPromotionPlan@960–1034` vs `deriveExpectedCreateExprSpecs@2118–2203`). | **Rejected same-file helper extraction for `F11`, `F09`, `F03`, and `F02`.** Redesigned `STUDIO-RF-001` (Wave 1A) around (1) planner/verifier deduplication and (2) internal sub-modules (`src/application/staging-promotion/*`) behind the `F11` public facade. |
| **Cycle 3** | **Challenge Assumption B: "Should `CS-W1` bundle `F09` and `F11` together?"** | Compared `F09:planSharedReviewCanonicalApplication` (`@1483–2305`) against `F11:buildStagingPromotionPlan` (`@775–1637`) and `F10:buildSharedReviewEvaluationsFromStagingReview` (`@1062–1520`). | **Split `CS-W1` into Wave 1A (`F11` only) and Wave 1B (`F09` + `F10`).** Proved that `F09`'s real cross-file duplication partner is `F10` (the 5-field proposal evaluator), whereas `F11`'s duplication is internal to `F11` (`deriveExpectedCreateExprSpecs` and expected-op builders). |
| **Cycle 4** | **Challenge Assumption C: "Can the three AI Review Panels (`F20`, `F22`, `F28`) or the two Storage Adapters (`F02`, `F03`) be merged?"** | Traced persistence and grounding boundaries across `F20`, `F22`, `F28` and `F02`, `F03`. Verified that `F20` is strictly RAM-only (`ramEvaluationsByScopedKey`) and must never write to `termforge-review-inbox-v1`, whereas `F28` writes opt-in durable `saved-lexicon` proposals to `F02`. | Established the **Explicit "When NOT to Unify" Policy Table (Section 4.3)**: unify only `resolveAiProviderCapability` / `useAiPlanConsentBinding` across `F20`/`F22`/`F28`, and unify `InMemory` vs `Dexie` prechecks *within* `F02` and *within* `F03`, while **forbidding** cross-store or cross-panel persistence unification. |
| **Cycle 5** | **Cross-Cut Discovery in Medium-Score Files (`F13`, `F24`, `F27`, `F31`, `F34`, `F36`)** | Inspected `F13` (`writing-qa-bilingual.ts`), `F36` (`siwc-runtime.ts`), and the 4 UI retrieval surfaces (`F24`, `F27`, `F31`, `F34`). Discovered 75 lines of verbatim JSON envelope duplication in `F36:788–974`, 3 bidirectional check duplications in `F13:564–1213`, and 4 copies of the 115-line explicit local semantic query hook in `F24`/`F27`/`F31`/`F34`. | Added **`STUDIO-RF-006`** (bidirectional multiset diff helpers in `F13`), **`STUDIO-RF-012`** (JSON/SSE envelope helpers in `F36`), and `useExplicitLocalSemanticQuery` in **`STUDIO-RF-008`** (explicitly excluding `F26`'s debounced modal query). |
| **Cycle 6** | **Self-Critique, Blast-Radius Verification & No-Change Guardrails** | Audited all 12 proposals (`STUDIO-RF-001`–`STUDIO-RF-012`) against project invariants (single-writer canonical mutations, 16 pinned dependencies, qualified lockfile, G1/G4/G5/G6 gates, zero schema/UI/copy changes) and verified 37/37 coverage. | Formalized the **7-file `HOLD / NO-CHANGE` register (Section 6.2)** (`F05`, `F18`, `F21`, `F23`, `F33`, `F35`, `F37`) so future refactoring dispatches do not waste cycles or introduce churn on high-health or static-catalog files. |

---

## 8. Completion Manifest

- **Assignment File Read in Full:** `docs/product-research/05-codescene-post-hardening/CS-INDEPENDENT-REFACTORING-RESEARCH-ASSIGNMENT.md`
- **Target Files Inspected:** `37 / 37` (`F01` through `F37`, `100%` `INSPECTED`)
- **Prioritized Proposals Defined:** `12` (`STUDIO-RF-001` through `STUDIO-RF-012`) organized into `5` coherent waves (`Wave 1A`, `Wave 1B`, `Wave 2`, `Wave 3`, `Wave 4`, `Wave 5`) plus `7` explicit `HOLD / NO-CHANGE` files
- **Report Written To:** `docs/product-research/05-codescene-post-hardening/CS-INDEPENDENT-REFACTORING-RESEARCH-REPORT.md`
- **Product, Test, Config, Dependency, or Lockfile Modifications:** `0` (strictly research-only)
- **Status:** `COMPLETE — STOPPED FOR ARCHITECT REVIEW`
