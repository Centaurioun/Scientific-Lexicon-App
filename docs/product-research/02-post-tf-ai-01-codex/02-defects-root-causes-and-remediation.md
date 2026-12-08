# 02 — Defects, root causes and proposed remediation

This register separates source-confirmed issues from hypotheses and verification gaps. None was dynamically reproduced in this research. Severity describes plausible impact; confidence describes how strongly current evidence supports the specific claim.

## Source-confirmed narrow issues

### TF2-CODEX-A02-F-001 — Inactive forms can satisfy missing-language discovery

- **Category / affected job:** Defect in Enrichment task projection; a curator wants active concepts with missing EN/TR forms surfaced accurately.
- **Severity / confidence:** Medium impact on work discovery; high confidence in the narrow indexing behavior, no runtime reproduction.
- **Evidence:** `CONFIRMED-SOURCE`, limited to the projection. In [`discoverMissingFieldTasks`](../../../src/application/enrichment-tasks.ts#L85-L144), every expression in `validSnapshot.expressions` is added at lines 111–130, then `hasEn`/`hasTr` is computed from that list at lines 135–143 without checking expression lifecycle. The neighboring saved-review projection skips inactive expressions ([`saved-lexicon-review.ts`](../../../src/application/saved-lexicon-review.ts#L181-L204)).
- **Expected / actual:** An inactive historical English form should not fulfill the active English-form requirement for an active concept. Source projection counts it and may omit the `missing-en` task; it also passes that inactive form in candidate context.
- **Root cause:** The enrichment index is lifecycle-agnostic. There is no evidence that the historical expression was meant to count as current coverage.
- **Safe trace:** Synthetic active concept with one inactive EN expression and no active EN expression; trace projection to `hasEn` and `eligibleKinds`. No production store required.
- **Remedy options:** Targeted active-expression filtering; or share a lifecycle-aware projection primitive with explicit feature policy. No change only if the Owner establishes that inactive terms intentionally satisfy coverage and the UI labels that meaning.
- **Future acceptance:** Cover active/inactive concepts, active/inactive expressions, both languages, shared forms, protected forms, and merged/archived states. Verify task discovery and selected context agree without deleting history.

### TF2-CODEX-A06-F-001 — Composed and decomposed Turkish dotted-I can use different match keys

- **Category / affected job:** Unicode matching defect candidate in Turkish lexical/morphology comparisons; editors may paste canonically equivalent text in a different Unicode form.
- **Severity / confidence:** Low-to-medium potential false-negative impact; high confidence in the helper’s distinct output keys, end-to-end affected scope remains unverified.
- **Evidence:** `CONFIRMED-SOURCE` for key transformation; `COVERAGE-GAP / NOT-RUN` for user-visible match consequences. [`turkishSurfaceLowercase`](../../../src/application/turkish-tokenizer.ts#L82-L100) maps code point `İ` to `i` and ASCII `I` to dotless `ı`, while preserving a following combining dot; its key for precomposed `İ` therefore differs from decomposed `I + U+0307`. Tokenizer stores this lower surface ([`turkish-tokenizer.ts`](../../../src/application/turkish-tokenizer.ts#L266-L275)); relevant consumers include Turkish bilingual comparison and morphology ([`writing-qa-bilingual.ts`](../../../src/application/writing-qa-bilingual.ts#L205-L210), [`turkish-morphology.ts`](../../../src/application/turkish-morphology.ts#L1162-L1180)).
- **Root cause:** Offset-preserving per-code-point casing prioritizes same-length UTF-16 comparison keys. One inspected consumer, editorial profile collision checking, normalizes to NFC first ([`editorial-profiles.ts`](../../../src/application/editorial-profiles.ts#L76-L88)); the reviewer therefore narrowed the issue to raw-input callers that do not canonicalize. It is not a blanket claim that all Turkish features fail, nor evidence of source-span corruption.
- **Alternatives:** Preserve exact source text and add a separately specified comparison key plus source-boundary map; introduce a shared comparison policy only if several callers need it; or keep code-point-sensitive matching and document the limitation. Do not normalize manuscript text in place.
- **Future acceptance:** NFC/NFD pairs for dotted-I, `I/İ/ı/i` distinctions, symbol-sensitive `p53/P53`, `Co/CO`, `CD4+/CD4++`, and `TNF-α`; exact source slices must still match the original decomposed text. Run only in isolated synthetic contexts after separately authorized implementation.

## Unconfirmed integrity and reliability questions

### TF2-CODEX-A04-F-001 — Changed staging plan may inherit an earlier operation receipt

- **Category:** Verification finding / hardening hypothesis, not a confirmed defect or canonical write bypass.
**Severity / confidence:** Medium data-integrity and provenance impact; high confidence in the source predicate and ordinary reachable sequence, not runtime reproduced. Potential impact is falsely marking a revised staged value as already promoted; the canonical record may still correctly contain the earlier value.

**Evidence:** `CONFIRMED-SOURCE` for the mismatched attribution path, `NOT-RUN` for execution. [`reconcileStagingPromotionWithCanonicalSnapshot`](../../../src/application/staging-promotion.ts#L1308-L1369) indexes audit by `opId` only and accepts all planned op IDs without checking that each audit row belongs to the current `batchId`, generation, or payload. Existing operation IDs are based on target/row/field and can remain stable when the selected field value changes; batch IDs include collection revision and can change on that edit ([`staging-promotion.ts`](../../../src/application/staging-promotion.ts#L1032-L1039), [`staging-promotion.ts`](../../../src/application/staging-promotion.ts#L1143-L1207)). Editing a staged value advances collection revision while retaining its decision object ([`staging-collections.ts`](../../../src/domain/staging-collections.ts#L1082-L1129)). The panel offers receipt attachment from the current plan/reconciliation check ([`StagingPromotionAndAiPanel.tsx`](../../../src/features/exchange/StagingPromotionAndAiPanel.tsx#L985-L994), [`StagingPromotionAndAiPanel.tsx`](../../../src/features/exchange/StagingPromotionAndAiPanel.tsx#L1795-L1822)).

**Safe trace (source-derived, not executed):** promote existing concept field value TR=A; canonical write succeeds but staging receipt save fails. Edit the same staged field to TR=B, retain/reaffirm the target/field decision, and rebuild at the new collection revision. Stable op IDs can still appear in canonical audit while the new batch ID/payload differs. Reconciliation can infer that B was promoted based on A's prior audit entry. A focused synthetic test should discriminate this path from the already-covered same-plan crash/retry path.

**Root cause:** receipt reconstruction treats operation-ID presence as sufficient evidence of the current planned value. Canonical apply/replay is digest-bound; cross-store reconstruction is weaker. The integrity reviewer confirmed no canonical transaction/generation CAS defect in the inspected path.

**Remedy options:** require each matched audit entry’s batch ID and generation to match this plan, and verify canonical batch digest against the exact planned payload before reconstructing row attribution; if IDs are present only under an earlier/different batch, mark conflict and require re-review. Keep no-change only if a proof shows the revised-plan path cannot occur under supported UI transitions.

**Future acceptance:** same-plan receipt-save failure recovers without duplicate writes (existing positive control); changed-value/rebuilt-plan case must not recover as promoted; wrong batch/generation/digest and partial audit remain conflict; matching exact plan still recovers. Do not require recovery after RAM-only staging itself is lost, and do not conflate this issue with canonical atomicity.

### TF2-CODEX-A03-F-002 / F-003 — Remaining durable-store fault combinations are a verification gap

- **Category:** Verification gaps, not defects. **Severity/confidence:** High consequence if a fault window exists; current evidence insufficient to assign a defect or confidence in failure.
- **Evidence:** `COVERAGE-GAP / NOT-RUN` only for combinations beyond existing focused synthetic coverage. Independent review found authored unit tests already cover selected-field effects and rejected/unselected fields (`tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts#L610-L850`), the 250-operation cap/dependency grouping (`#L855-L946`), and canonical-commit / staging-receipt-save failure with same-plan recovery and no duplicate write (`#L947-L1042`). The existing report had missed those test bodies. They were read during adversarial review but were not run here. The shared-store/E2E and UI still require exact-head execution before behavior claims.
- **Narrow residual:** combinations of genuine durable IndexedDB transaction/quota failure, tab close/reload and restore collision with changed-plan reconciliation remain unverified. The backup/rollback checkbox on promotion is a readiness recommendation and user attestation, not proof of a downloaded backup artifact or digest; do not label it a proof bypass. Canonical destructive restore separately rechecks live digest/generation/revision and typed confirmation inside its transaction ([`dexie-library.ts`](../../../src/adapters/storage/dexie-library.ts#L967-L1087)).
- **Future verification:** only add fault cases where a concrete decision depends on them. Inspect exact canonical snapshot/audit and staging receipt after interruption; distinguish same-plan recovery from the changed-plan attribution issue in A04-F-001. RAM-only staging is intentionally ephemeral and need not survive whole-tab loss.

### TF2-CODEX-A05-F-001 — Historical large Discover packets had uncertain live reliability

- **Category:** Historically reported workflow failure, current runtime condition not verified.
- **Severity / confidence:** High reported impact; high confidence that the P0 handoff records the failures, low confidence that it persists at this commit/runtime.
- **Evidence:** `HISTORICAL-REPORT` in the P0 partial handoff: one local ChatGPT request reportedly succeeded, while a 120-group packet timed out repeatedly and the cause remained open ([`P0-PARTIAL-HANDOFF-2026-12-08.md`](../../../docs/product-design/tf-ai-01/P0-PARTIAL-HANDOFF-2026-12-08.md#L11-L19)). Current source has a 20-group SIWC packet cap and terminal response-completion checks with explicit uncertain-after-dispatch behavior ([`discover-ai-review.ts`](../../../src/application/discover-ai-review.ts#L61-L87), [`siwc-runtime.ts`](../../../src/server/siwc/siwc-runtime.ts#L753-L955)). Those are source corrections/controls, not a live pass.
- **Recommendation:** Do not reopen a proven source defect or increase timeouts blindly. Preserve no-auto-retry for uncertain dispatch. If live verification is later explicitly authorized, instrument stage timings without prompts/credentials, use synthetic payloads, and distinguish browser, route, auth, upstream and response-completion stages.

## Hypotheses explicitly not promoted to defects

- **A07-F-001 (touch target):** source suggests the search clear icon is small, but computed hit area, layout, touch behavior and WCAG outcome are unknown. Keep as `STATIC-RISK / NOT OBSERVED`, not a compliance finding. Reviewer confirmed that CSS and surrounding hit area need rendered measurement ([A07](agent-reports/A07-product-ux.md#L68-L77)).
- **A03-F-001 (large staging workspace):** maintainability/UI improvement opportunity only. Line count and co-location do not prove runtime coupling or user failure.
- No confirmed canonical atomicity, backup-proof bypass, stale-write data loss, provider privacy breach, AI scientific error, Turkish scientific mistranslation, or accessibility violation was established in this static pass.

## Prioritization and failure impact

1. Clarify the enrichment lifecycle issue and add focused projection acceptance criteria first; narrow, source-grounded correctness issue with low-risk discrimination.
2. Review A04 receipt identity together with A03 interruption paths; prioritize proof before proposing any architecture change. Keep the hypothesis conditional until a counterexample is found.
3. Preserve the reported Discover live uncertainty as a separate operational evidence issue. No live request was made in this assignment.
4. Treat the Unicode key mismatch as a bounded coverage gap; design comparison and span mapping separately, and do not broaden into a normalization rewrite.
5. UX, performance and architecture concerns remain in improvement/verification reports, not this defect register.

No test or runtime command was executed. All acceptance tests above are future proposals, not performed verification.
