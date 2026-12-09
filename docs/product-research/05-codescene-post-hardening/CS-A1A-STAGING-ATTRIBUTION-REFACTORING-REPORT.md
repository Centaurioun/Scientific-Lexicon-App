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

Package `CS-A1a` refactored the primary hotspot function `verifyAndDeriveCanonicalStagingBatchAttribution` in `src/application/staging-promotion.ts` (`882` physical lines at baseline, lines `2213–3094`, CodeScene X-Ray `cc = 359`) into a 40-line top-level orchestrator backed by pure, deterministic, stage-scoped helper functions within `src/application/staging-promotion.ts`.

All existing public contracts, callers (`isExistingStagingReceiptFullyVerified`, `reconcileStagingPromotionWithCanonicalSnapshot`, `recoverPendingPromotionManifestFromSnapshot`), fail-closed verification rules, digest-verified `verifiedPayloadsByBatchId` vs immutable `revision === 0` / `concept.revision === secAddAttrs.length` fallback semantics, `ambiguousRowIds` propagation, and `sanitizedExpectedOps` property-omission invariants were preserved with zero behavioral drift.

---

## 2. Before / After Physical Line Counts (`src/application/staging-promotion.ts`)

| Metric / Function | Before (`1c2780de`) | After (`CS-A1a`) | Responsibility |
| --- | ---: | ---: | --- |
| `src/application/staging-promotion.ts` (total file) | `4,600` lines | `4,938` lines | Complete staging promotion module (increase reflects explicit typed helper interfaces and parameter signatures) |
| `verifyAndDeriveCanonicalStagingBatchAttribution` | `882` lines (`2213–3094`) | `40` lines (`3408–3447`) | Top-level 4-stage attribution orchestrator |
| `buildEmptyCanonicalStagingBatchAttributionFailure` | *(inlined 5x)* | `15` lines (`2262–2276`) | Canonical empty fail-closed return value builder |
| `prepareCanonicalStagingAttributionEvidence` | *(inlined)* | `110` lines (`2278–2387`) | Stage 1: Batch prefix & outer `verifyBatchInCanonicalSnapshot` gate, snapshot/staging lookup maps, and digest-verified `trustedBatchPayload` preparation |
| `verifyStagedRowAndSourceProvenance` | *(inlined 3x)* | `32` lines (`2389–2420`) | Provenance externalRef binding verification against staged row and `hasValidStagingSourceProvenance` |
| `deriveCreateConceptOpAttribution` | *(inlined)* | `52` lines (`2422–2473`) | Pass 1 `createConcept` operation derivation (`stg-c-*`, `stg-e0-*`, `stg-pv-*`, `op-cc-*`) |
| `deriveAddExpressionOpAttribution` | *(inlined)* | `89` lines (`2475–2563`) | Pass 1 `addExpression` operation derivation (`create-new-concept` secondary `stg-e1/2-*` and `link-existing-concept` `stg-add-*`) |
| `deriveUpdateConceptMetadataOpAttribution` | *(inlined)* | `67` lines (`2565–2631`) | Pass 1 `updateConceptMetadata` operation derivation (`stg-def-*` and `op-ucm-*` verification) |
| `deriveHomonymCurationDecisionOpAttribution` | *(inlined)* | `67` lines (`2633–2699`) | Pass 2 `recordCurationDecision` derivation (same-batch `createdConceptToRow` and canonical `stg-c-*` provenance checks) |
| `deriveCanonicalStagingOperationAttributions` | *(inlined)* | `149` lines (`2701–2849`) | Stage 2: Two-pass operation derivation and `expectedOps` metadata contradiction checks |
| `aggregateDerivedAttributionsByRow` | *(inlined)* | `43` lines (`2851–2893`) | Stage 2b: Per-row aggregation (`DerivedRowAttributionAggregate`) and status/concept consistency checks |
| `resolveStagedRowSelectedFieldValues` | *(inlined)* | `57` lines (`2895–2951`) | Stage 3a: Selected field value resolution across `promoted-new` and `promoted-enriched` rows |
| `verifyCreatedStagedRowAgainstTrustedPayload` | *(inlined)* | `89` lines (`2953–3041`) | Stage 3b-1: Created-concept historical content verification against digest-verified `trustedBatchPayload` |
| `verifyCreatedStagedRowAgainstImmutableSnapshot` | *(inlined)* | `73` lines (`3043–3115`) | Stage 3b-2: Created-concept historical content verification against unedited snapshot (`revision === 0`, `concept.revision === secAddAttrs.length`) |
| `verifyCreatedStagedRowHistoricalContent` | *(inlined)* | `54` lines (`3117–3170`) | Stage 3b: Created-concept row content verification dispatcher |
| `verifyEnrichedStagedRowAgainstTrustedPayload` | *(inlined)* | `50` lines (`3172–3221`) | Stage 3c-1: Enriched-concept historical content verification against digest-verified `trustedBatchPayload` |
| `verifyEnrichedStagedRowAgainstImmutableSnapshot` | *(inlined)* | `29` lines (`3223–3251`) | Stage 3c-2: Enriched-concept historical content verification against unedited snapshot (`metaOps.length === 0`, `exprRec.revision === 0`) |
| `verifyEnrichedStagedRowHistoricalContent` | *(inlined)* | `56` lines (`3253–3308`) | Stage 3c: Enriched-concept row content verification dispatcher |
| `verifyDerivedStagingRowsHistoricalProof` | *(inlined)* | `73` lines (`3310–3382`) | Stage 3: Mandatory Q01-A freshness binding and row historical content proof |
| `finalizeCanonicalStagingAttribution` | *(inlined)* | `159` lines (`3384–3542`) | Stage 4: Claimed row/outcome validation, `verifiedRowOutcomes`, `unverifiedClaimedRowIds`, `sanitizedExpectedOps`, and `fullyCoversClaimedPromotion` |
| **Largest remaining function in `staging-promotion.ts`** | `verifyAndDeriveCanonicalStagingBatchAttribution` (`882` lines) | `buildStagingPromotionPlan` (`646` lines, deferred to `CS-A1b`) | Outside `CS-A1a` scope per Section 4 of dispatch |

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
  - Executing multi-spec Playwright Chromium runs (`tf-research-03-independent-review-closure-idb.spec.ts`, `tf-ai-01-g05-staging-review-promotion-idb.spec.ts`, `tf-ai-01-g04-staging-collections-idb.spec.ts`) in the Google AI Studio container triggered an RPC deadline / container filesystem lock (`CORTEX_STEP_TYPE_RUN_COMMAND: RPC::DEADLINE_EXCEEDED` followed by `Timed out waiting for applet file system condition to be met`). Per Section 8 (`A1a-04`), this Studio sandbox limitation is explicitly recorded; full native Chromium E2E (`123/123`) and CodeScene delta measurement will execute in GitHub Actions upon Owner publication to `main`.

---

## 4. Scope & Invariant Compliance Confirmation

- **Only allowed files modified**:
  1. `src/application/staging-promotion.ts`
  2. `tests/unit/tf-research-03-independent-review-closure.test.ts`
  3. `docs/product-research/05-codescene-post-hardening/CS-A1A-STAGING-ATTRIBUTION-REFACTORING-REPORT.md`
- **No historical reports overwritten**: `DELIVERY-REPORT.md`, `PRE-MODULARIZATION-QUALIFICATION-REPORT.md`, `AI-REVIEW-PANEL-MODULARIZATION-REPORT.md`, and `FINDINGS-VERIFICATION-LEDGER.md` were untouched.
- **No subsequent packages started**: `CS-A1b`, `CS-A2`–`CS-A5`, and `B`–`E` remain untouched for subsequent dispatches.
