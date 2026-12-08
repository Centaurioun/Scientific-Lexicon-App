# 02 — Defects, root causes, and remediation proposals

This register separates source-confirmed narrow facts from runtime reproduction. Severity estimates impact if the described path is reached; confidence refers to evidence strength, not severity.

## TF2-CGPT-F-001 — Cross-collection staging recovery may misattribute a canonical commit

- **Class:** Data integrity / recovery and provenance defect candidate
- **Affected job:** Reconcile separate imported collections and safely recover a promotion interrupted between canonical commit and staging receipt.
- **Severity/confidence:** High potential impact to audit/provenance; medium confidence in end-to-end manifestation because the exact multi-collection scenario was not run.
- **Evidence:** CONFIRMED-SOURCE for identity construction and recovery predicate; NOT REPRODUCED at runtime.
- **Source:** G04 contract defines stable row identity from source identity and physical row number while keeping collection identity separate ([G04 contract §3](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/docs/product-design/tf-ai-01/G04-STAGING-STORAGE-CONTRACT.md)). Source constructs rowId as sourceId plus row number while separately recording collectionId ([staging-collections.ts lines 958–962](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/domain/staging-collections.ts#LL958-L962)). For enrichment, promotion derives expression IDs from targetId, rowId, and field kind, and opId from that expression ID ([staging-promotion.ts lines 1034–1038](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/staging-promotion.ts#LL1034-L1038)); metadata update opId also derives from targetId and rowId ([lines 1145–1147](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/staging-promotion.ts#LL1145-L1147)). Recovery constructs audit lookup by opId and accepts the batch when all planned opIds occur in audit or a matching batch record exists ([lines 1313–1343](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/staging-promotion.ts#LL1313-L1343)).
- **Triggering path:** Import identical source bytes and mapping into two collection identities; produce the same row identity in each; separately prepare a promotion to the same canonical target/field; commit the first plan but lose its staging receipt; then examine recovery of the other plan. The G05 test covers recovery of a same-plan interruption but does not cover two collections with shared row identity ([G05 promotion test lines 947–1023](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts#LL947-L1023)).
- **Root cause:** Recovery treats operation ID presence as sufficient evidence of this planned batch’s execution. Operation identity omits collection/batch identity for existing-target enrichment, while batch identity includes it. The audit query does not prove ownership or payload equivalence.
- **Remedy options:** (A) Recovery requires canonical batch record with exact batchId and payload digest plus matching expected operation set; only use audit fallback if each audit entry binds to that same immutable plan identity. (B) Scope operation IDs to the exact immutable promotion plan/collection identity while preserving idempotency on retry of that same plan. (C) Keep current behavior but block recovery if collection provenance is not provable; safer but leaves manual reconciliation.
- **Validation proposal:** Create two collections from the same synthetic source and mapping; mutate one working field differently; prepare both toward the same target; commit one, inject crash before receipt, reload, recover the other. Assert the second plan is not marked committed and its source/target/field provenance is not conflated. Also test identical-plan retry, partial batches, stale target and explicit receipt replay. Verify canonical audit, target values and both staging receipts. No execution was performed.
- **No-change alternative:** Keep only if a future formal invariant proves opIds cannot collide across independently promotable collections. Current source and G04 row identity do not establish that invariant.

## TF2-CGPT-F-002 — Phrasebank Turkish advisory folding is not Turkish-aware

- **Class:** Language-sensitive retrieval defect/improvement
- **Severity/confidence:** Low; high confidence in the narrow behavior.
- **Evidence:** CONFIRMED-SOURCE.
- **Source:** searchPhrasebank lowercases the query and text with generic JavaScript toLowerCase when advisoryFoldedSearch is enabled ([phrasebank-discovery.ts lines 77–108](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/phrasebank-discovery.ts#LL77-L108)); Turkish casing elsewhere explicitly maps I→ı and İ→i ([turkish-tokenizer.ts lines 46–55](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/turkish-tokenizer.ts#LL46-L55)).
- **Expected/actual:** The optional display lookup may fail to equate Turkish dotted/dotless forms according to the language tag or may conflate forms under generic casing. Exact matching remains default and stored expressions are not merged.
- **Remedy/test:** Normalize advisory queries and stored haystacks with the language-specific rule selected from each record; preserve exact mode and show that the match is advisory. Test Turkish-tagged I/ı, İ/i and mixed-language phrase variants; ensure English and scientific symbols retain their own behavior.

## TF2-CGPT-F-003 — Paired Writing QA labels and instructions remain English under Turkish locale

- **Class:** Localization/accessibility defect
- **Severity/confidence:** Low; high confidence in rendered string source, no live screen-reader observation.
- **Evidence:** CONFIRMED-SOURCE.
- **Source:** SECTION_OPTIONS uses literal English labels ([WritingQaWorkspace.tsx lines 45–57](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/writing-qa/WritingQaWorkspace.tsx#LL45-L57)); paired workflow instructions are English and number formatting is fixed to en-US ([lines 599–610](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/writing-qa/WritingQaWorkspace.tsx#LL599-L610)); segment selector aria-label is assembled in English and options use those constants ([lines 637–651](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/writing-qa/WritingQaWorkspace.tsx#LL637-L651)).
- **Remedy/test:** Move labels/help/accessibility names into locale catalog, use locale-aware number formatting and verify EN/TR visible labels, announcements and segment identity with a future browser accessibility check.

## TF2-CGPT-F-004 — README route count and route allowlist disagree

- **Class:** Documentation accuracy, low
- **Evidence:** README says eight routes; exact allowlist contains nine and includes /settings ([route types lines 14–24](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/features/global-search/global-search-types.ts#LL14-L24)).
- **Remedy:** Reconcile product map docs in a separately authorized documentation task. Do not infer broken navigation; route page and settings workspace exist.

## Not established as current defects

- **P0 Discover timeout:** The 2026-12-08 P0 handoff reports one successful request and repeated slow/failing high-group requests after timeout changes. It explicitly says a root cause is not established and distinguishes provider time-to-first-response, body completion, terminal state, cancellation, 429/5xx, local lifecycle and retry behavior. This stream did not call a provider or reproduce the timeout. Status: HISTORICAL-REPORT / NOT REPRODUCED. Do not claim fixed or currently failing. Future safe work: instrument synthetic/stubbed stage timings and exact request lifecycle; live validation requires separate authorization.
- **Provider security:** Reviewed source slices show caller authorization, request bounds, server-side transport and guarded local SIWC flows. No exploit was established in that scope; this is not a full security audit.
- **Large modules:** Several application/workspace files are large, but line count alone is not a defect. Refactor only around demonstrated responsibility or testability costs.
- **Missing runtime evidence:** No preview or browser was available. Layout, behavior, performance and cross-tab conclusions stay unverified.

No application source, tests, config or existing docs were edited. These are proposals only.