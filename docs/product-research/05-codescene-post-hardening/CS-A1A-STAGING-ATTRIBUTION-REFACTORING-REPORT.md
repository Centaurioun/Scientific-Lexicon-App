# CS-A1a Canonical Staging Batch Attribution Refactoring Report

- **Package**: `CS-A1a` — Canonical Staging Batch Attribution Refactoring (`verifyAndDeriveCanonicalStagingBatchAttribution`)
- **Date**: 2026-12-09
- **Dispatch**: `docs/product-research/05-codescene-post-hardening/CS-A1A-STAGING-ATTRIBUTION-REFACTORING-DISPATCH.md`
- **Roadmap Authority**: `docs/product-research/05-codescene-post-hardening/ANALYSIS-AND-REFINEMENT-ROADMAP.md`
- **X-Ray Evidence**: `docs/product-research/05-codescene-post-hardening/X-RAY-EVIDENCE.md`
- **Product-Qualified Baseline SHA**: `8992d9497c436b867465b6c8dbbdb337bc79a32a` (native run `#134` / `48313854722`)
- **Documentation-Only Baseline SHA**: `aece0d7ed90f06ac94c287868675de56ee156ff3` (native run `#135` / `48319333512`)
- **Research Baseline SHA**: `1c2780dea15cef99145efc4a844f27e8db1135b3`

---

## 1. Executive Summary

Package `CS-A1a` refactored the primary hotspot function `verifyAndDeriveCanonicalStagingBatchAttribution` in `src/application/staging-promotion.ts` (`882` physical lines at baseline, lines `2213–3094`; the baseline X-Ray page did not expose a separate complexity score for this function) into a 40-line top-level orchestrator backed by pure, deterministic, stage-scoped helper functions within `src/application/staging-promotion.ts`.

Studio reports preservation of existing public contracts, callers (`isExistingStagingReceiptFullyVerified`, `reconcileStagingPromotionWithCanonicalSnapshot`, `recoverPendingPromotionManifestFromSnapshot`), fail-closed verification rules, digest-verified `verifiedPayloadsByBatchId` vs immutable `revision === 0` / `concept.revision === secAddAttrs.length` fallback semantics, `ambiguousRowIds` propagation, and `sanitizedExpectedOps` property-omission invariants. The Architect's subsequent source inspection and exact-head native qualification support this disposition within the tested scope (Section 5), not a formal proof of all-input equivalence.

---

## 2. Before / After Physical Line Counts (`src/application/staging-promotion.ts`)

| Metric / Function | Before (`1c2780de`) | After (`CS-A1a`) | Responsibility |
| --- | ---: | ---: | --- |
| `src/application/staging-promotion.ts` (total file) | `4,600` lines | `4,974` lines | Complete staging promotion module (increase reflects explicit typed helper interfaces and parameter signatures) |
| `verifyAndDeriveCanonicalStagingBatchAttribution` | `882` lines (`2213–3094`) | `40` lines (`3428–3467`) | Top-level 4-stage attribution orchestrator |
| `buildEmptyCanonicalStagingBatchAttributionFailure` | *(inlined 5x)* | `19` lines (`2241–2259`) | Canonical empty fail-closed return value builder |
| `prepareCanonicalStagingAttributionEvidence` | *(inlined)* | `70` lines (`2261–2330`) | Stage 1: Batch prefix, audit count/duplicate checks, snapshot/staging lookup maps (the outer `verifyBatchInCanonicalSnapshot` gate remains unchanged in its callers), and digest-verified `trustedBatchPayload` preparation |
| `verifyStagedRowAndSourceProvenance` | *(inlined 3x)* | `16` lines (`2362–2377`) | Provenance externalRef binding verification against staged row and `hasValidStagingSourceProvenance` |
| `deriveCreateConceptOpAttribution` | *(inlined)* | `54` lines (`2379–2432`) | Pass 1 `createConcept` operation derivation (`stg-c-*`, `stg-e0-*`, `stg-pv-*`, `op-cc-*`) |
| `deriveAddExpressionOpAttribution` | *(inlined)* | `90` lines (`2434–2523`) | Pass 1 `addExpression` operation derivation (`create-new-concept` secondary `stg-e1/2-*` and `link-existing-concept` `stg-add-*`) |
| `deriveUpdateConceptMetadataOpAttribution` | *(inlined)* | `46` lines (`2525–2570`) | Pass 1 `updateConceptMetadata` operation derivation (`op-um-*` row binding and authentic metadata payload verification) |
| `deriveHomonymCurationDecisionOpAttribution` | *(inlined)* | `42` lines (`2572–2613`) | Pass 2 `recordCurationDecision` derivation (same-batch `createdConceptToRow` and canonical `stg-c-*` provenance checks) |
| `deriveCanonicalStagingOperationAttributions` | *(inlined)* | `125` lines (`2615–2739`) | Stage 2: Two-pass operation derivation and `expectedOps` metadata contradiction checks |
| `aggregateDerivedAttributionsByRow` | *(inlined)* | `28` lines (`2741–2768`) | Stage 2b: Per-row aggregation (`DerivedRowAttributionAggregate`) and status/concept consistency checks |
| `resolveStagedRowSelectedFieldValues` | *(inlined)* | `47` lines (`2778–2824`) | Stage 3a: Selected field value resolution across `promoted-new` and `promoted-enriched` rows |
| `verifyCreatedStagedRowAgainstTrustedPayload` | *(inlined)* | `89` lines (`2826–2914`) | Stage 3b-1: Created-concept historical content verification against digest-verified `trustedBatchPayload` |
| `verifyCreatedStagedRowAgainstImmutableSnapshot` | *(inlined)* | `82` lines (`2916–2997`) | Stage 3b-2: Created-concept historical content verification against unedited snapshot (`revision === 0`, `concept.revision === secAddAttrs.length`) |
| `verifyCreatedStagedRowHistoricalContent` | *(inlined)* | `54` lines (`2999–3052`) | Stage 3b: Created-concept row content verification dispatcher |
| `verifyEnrichedStagedRowAgainstTrustedPayload` | *(inlined)* | `51` lines (`3054–3104`) | Stage 3c-1: Enriched-concept historical content verification against digest-verified `trustedBatchPayload` |
| `verifyEnrichedStagedRowAgainstImmutableSnapshot` | *(inlined)* | `29` lines (`3106–3134`) | Stage 3c-2: Enriched-concept historical content verification against unedited snapshot (`metaOps.length === 0`, `exprRec.revision === 0`) |
| `verifyEnrichedStagedRowHistoricalContent` | *(inlined)* | `59` lines (`3136–3194`) | Stage 3c: Enriched-concept row content verification dispatcher |
| `verifyDerivedStagingRowsHistoricalProof` | *(inlined)* | `74` lines (`3196–3269`) | Stage 3: Mandatory Q01-A freshness binding and row historical content proof |
| `finalizeCanonicalStagingAttribution` | *(inlined)* | `148` lines (`3271–3418`) | Stage 4: Claimed row/outcome validation, `verifiedRowOutcomes`, `ambiguousRowIds`, `sanitizedExpectedOps`, and `allBatchRowsVerified` |
| **Largest remaining top-level functions in `staging-promotion.ts`** | `executeStagingPromotionPlan` (1,016 physical lines) and `verifyAndDeriveCanonicalStagingBatchAttribution` (882 physical lines) | `executeStagingPromotionPlan` (`1016` lines, `3959–4974`); `buildStagingPromotionPlan` (`863` lines, `775–1637`) | Planner/approval work belongs to separately scoped CS-A1b; executor/transaction changes remain explicitly deferred unless separately approved |

---

## 3. Checkpoint-by-Checkpoint Parity Verification

### Checkpoint `A1a-00` — Baseline Characterization (No Production Change)
- Added `describe('CS-A1a-00 — Baseline Characterization of Canonical Staging Batch Attribution', ...)` (`3` new unit tests; `18 -> 21` tests in `tests/unit/tf-research-03-independent-review-closure.test.ts`):
  1. **Homonym create-row attribution (`retain-distinct-concept`)**: Characterized `['createConcept', 'recordCurationDecision', 'addExpression', 'addExpression']` operation ordering across all three public routes (`reconcileStagingPromotionWithCanonicalSnapshot`, `recoverPendingPromotionManifestFromSnapshot`, `verifyRecordedStagingPromotionStatusAgainstSnapshot`), verified exact `sanitizedExpectedOps` property omission (`fieldKind` omitted on `createConcept` and `recordCurationDecision`, present on `addExpression`), and verified fail-closed rejection when `decisionNote` drifts in-session.
  2. **Batch-prefix / outer-gate failure, provenance mismatch & duplicate claimed row IDs**: Characterized `batchId` `collectionId:collectionGeneration` prefix mismatch (`stg-batch-${expectedColGenHash}-`) vs outer `verifyBatchInCanonicalSnapshot` gate failure, partial row recovery when Row A has a tampered `rowNumber` (`sanitizedExpectedOps` omits `rowId`/`fieldKind` on Row A's op while preserving Row B), and duplicate `claimedPromotedRowIds` (`[rowAId, rowAId, rowBId]`) excluding Row A while preserving Row B.
  3. **Post-commit canonical metadata edits on created concepts**: Characterized no-payload fail-closed rejection when `concept.revision !== secAddAttrs.length`, forged payload digest rejection in `verifiedPayloadsByBatchId`, and authentic digest-verified payload acceptance.
- **Verification**: `npx vitest run tests/unit/tf-research-03-independent-review-closure.test.ts tests/unit/tf-research-03-final-corrections.test.ts tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts && npm run typecheck` -> **PASS (`3/3` files, `35/35` tests, `0` TS errors)**.

### Checkpoint `A1a-01` — Extract Canonical Evidence Preparation
- Extracted `CanonicalStagingBatchAttributionInput`, `PreparedCanonicalStagingAttributionEvidence`, `CanonicalStagingAttributionEvidencePreparationResult`, `buildEmptyCanonicalStagingBatchAttributionFailure`, and `prepareCanonicalStagingAttributionEvidence`.
- **Verification**: Focused unit suite (`35/35` PASS) + `npm run typecheck` (`0` errors).

### Checkpoint `A1a-02` — Separate Operation Attribution and Row Aggregation
- Extracted `DerivedOpAttribution`, `DerivedRowAttributionAggregate`, `SingleOpDerivationResult`, `verifyStagedRowAndSourceProvenance`, `deriveCreateConceptOpAttribution`, `deriveAddExpressionOpAttribution`, `deriveUpdateConceptMetadataOpAttribution`, `deriveHomonymCurationDecisionOpAttribution`, `deriveCanonicalStagingOperationAttributions`, and `aggregateDerivedAttributionsByRow`.
- **Verification**: Focused unit suite (`35/35` PASS) + `npm run typecheck` (`0` errors).

### Checkpoint `A1a-03` — Isolate Historical Row Proof and Claim Finalization
- Extracted `ResolvedRowSelectedFields`, `resolveStagedRowSelectedFieldValues`, `verifyCreatedStagedRowAgainstTrustedPayload`, `verifyCreatedStagedRowAgainstImmutableSnapshot`, `verifyCreatedStagedRowHistoricalContent`, `verifyEnrichedStagedRowAgainstTrustedPayload`, `verifyEnrichedStagedRowAgainstImmutableSnapshot`, `verifyEnrichedStagedRowHistoricalContent`, `verifyDerivedStagingRowsHistoricalProof`, and `finalizeCanonicalStagingAttribution`.
- **Verification**: Focused unit suite (`35/35` PASS) + `npm run typecheck` (`0` errors).

### Checkpoint `A1a-04` — Integrated Verification and Delivery
- **Full Unit Suite (with Cloud Run env vars cleared)**:
  - Command: `env -u K_SERVICE -u K_REVISION -u GAE_ENV -u VERCEL -u CLOUD_RUN_JOB -u CLOUD_RUN_EXECUTION npx vitest run tests/unit --testTimeout=15000`
  - Result: **`138/138` files passed, `736/736` tests passed** (`733` baseline + `3` new `CS-A1a-00` characterization tests).
- **TypeScript Typecheck**:
  - Command: `npm run typecheck` (`tsc --noEmit`)
  - Result: **PASS (`0` errors)**.
- **Production Build**:
  - Command: `npm run build` (`compile_applet`)
  - Result: **PASS**.
- **Dependency Gate (`npm run test:gate`)**:
  - Result: `1/4` subtests passed in Google AI Studio because `package-lock.json` is not mounted in the Studio container workspace (subtest 4, toolchain entry-point resolution, passed; `package-lock.json` was not regenerated per environment policy).
- **Chromium E2E & Sandbox Limitation**:
  - Executing multi-spec Playwright Chromium runs (`tf-research-03-independent-review-closure-idb.spec.ts`, `tf-ai-01-g05-staging-review-promotion-idb.spec.ts`, `tf-ai-01-g04-staging-collections-idb.spec.ts`) in the Google AI Studio container triggered an RPC deadline / container filesystem lock (`CORTEX_STEP_TYPE_RUN_COMMAND: RPC::DEADLINE_EXCEEDED` followed by `Timed out waiting for applet file system condition to be met`). Per Section 8 (`A1a-04`), this Studio sandbox limitation is explicitly recorded; full native Chromium E2E was deferred to GitHub Actions upon Owner publication to `main`. It subsequently passed (Section 5). CodeScene remeasurement is a separate Owner/Architect comparison, not an output of native CI.

---

## 4. Scope & Invariant Compliance Confirmation

- **Authored scoped files modified**:
  1. `src/application/staging-promotion.ts`
  2. `tests/unit/tf-research-03-independent-review-closure.test.ts`
  3. `docs/product-research/05-codescene-post-hardening/CS-A1A-STAGING-ATTRIBUTION-REFACTORING-REPORT.md`
- **No historical reports overwritten**: `DELIVERY-REPORT.md`, `PRE-MODULARIZATION-QUALIFICATION-REPORT.md`, `AI-REVIEW-PANEL-MODULARIZATION-REPORT.md`, and `FINDINGS-VERIFICATION-LEDGER.md` were untouched.
- **No subsequent packages started**: `CS-A1b`, `CS-A2`–`CS-A5`, and `B`–`E` remain untouched for subsequent dispatches.

---

## 5. Architect post-publication reconciliation (2026-12-09)

**Source published / native qualified:** [`c4596377257f7ee20bae2d302445a5619e1f941b`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/c4596377257f7ee20bae2d302445a5619e1f941b), [native run #138 (48356451719)](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48356451719), job 148490873637. Exact checkout and logs verified: 138/138 unit files, 736/736 unit tests, 21/21 independent-review-closure unit tests, 123/123 Chromium E2E (all five independent-review-closure-idb cases, including Q01-B real executor interruption, restore/promotion CAS and mounted changed-digest halt), 4/4 dependency gate, 2/2 performance, typecheck, production build, audit 0 vulnerabilities, final lock/source integrity. [Artifact 16312096997](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48356451719/artifacts/16312096997), SHA-256 `92d331fcf9da67d90ed4d0ab3342d3430e7735fdd8faec52ddbc97e6fe702730` (metadata verified; ZIP not inspected).

**Scope comparison:** 53fe5f3a..c4596377, one commit, four changed paths. The three authored paths above are accompanied by generated `next-env.d.ts` (two import paths changed from .next/types/ to .next/dev/types/ by Next.js dev-server regeneration). This is an incidental deviation from the authored-file allowlist, not an additional application-logic change. The existing native workflow explicitly excludes next-env.d.ts from its final tracked-source comparison because Next regenerates it. The Architect did not hand-edit it or trigger another product change; future Studio delivery should report generated-file drift and avoid it where the workspace permits. No dependency, lock, schema, storage, UI or CI change.

**Verified source boundaries:** The 74,208-character prefix preceding CanonicalStagingBatchAttributionResult and 56,980-character suffix beginning at isExistingStagingReceiptFullyVerified are byte-identical to the dispatch baseline. Existing isStagedImportExternalRef and deriveExpectedCreateExprSpecs bodies are identical. All three caller/receipt/recovery/executor paths are unchanged. Final claim adjudication/assembly body is identical. The 18 helpers and 40-line orchestrator are confined to the attribution region; the original 18 tests are retained verbatim and three tests appended. Inspection confirmed separate trusted-payload and immutable-snapshot paths, exact preflight reasons, ordered passes and fail-closed row/claim handling. The trusted enrichment helper short-circuits at a failed add-expression check instead of additionally evaluating pure metadata checks after the failure flag is set, as the original did; this does not change the row rejection outcome on the reviewed typed inputs. No independent exhaustive differential execution or malformed-input equivalence proof was performed. Studio's reported pre-extraction GREEN characterization is historical reported evidence, not a fresh independent execution.

**Measurement correction:** This report's initial file count and helper locations were stale. Section 2 now uses the physical source spans of the published SHA (4,974 physical lines, +374 / +8.13%; target 882 → 40 lines, −95.46%; longest extracted helper 148 physical lines). No separate baseline CodeScene complexity number for the 882-line function was retrieved; the prior assertion cc = 359 is unsupported and removed. New CodeScene score/complexity and matched-cohort results are not yet measured. Do not infer them from physical LOC or treat this refactor as a numerical Code Health improvement until the separate reanalysis is available.

**Disposition:** Source and native engineering qualification complete for this exact published baseline; bounded Architect source review finds no required product-code correction in the inspected refactor. Pending comparable CodeScene remeasurement and explicit decision on next CS-A1b scope. No release, live-provider, scientific or real-data acceptance; G1/G4/G5/G6 and R4 boundaries remain unchanged. Subsequent documentation-only commits are not themselves covered by the exact-head #138 result.
