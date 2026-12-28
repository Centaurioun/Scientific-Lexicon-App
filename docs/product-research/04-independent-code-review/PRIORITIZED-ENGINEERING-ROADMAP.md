# Prioritized engineering roadmap (proposal)

**Authority:** This prioritizes review findings at pinned source `4fad756f14d5707373eb25423456544c89708982`. It does not dispatch implementation, approve schema/product changes, or establish release readiness. See [consolidated findings](CONSOLIDATED-FINDINGS.md) for adjudicated evidence and [C01 challenge](reviews/C01-ADVERSARIAL-REVIEW.md) for dissent.

## 1. Existing TF-HARDEN-01 closure conditions

Resolve the exact FC-R01–FC-R03 conditions under separate focused approval before structural refactoring of the affected paths:

1. **FC-R01: recovery attribution.** Make a recovered staging row success provable from the verified canonical operation/target/field mapping; leave ambiguous rows unresolved. Add a synthetic tampered-manifest case that retains a valid canonical batch digest/audit while changing the row outcome. Distinguish this from the implemented batch membership check.
2. **FC-R03: final payload authorization.** Demonstrate that each *post-reconciliation* `ProposedChange.digest` is exactly covered by the human-approved canonical digest or requires a fresh human confirmation. Include a multi-batch same-concept case and a deliberate payload divergence. The existing comparison between a generated `Approval.digest` and `proposal.digest` is valuable but does not by itself prove what the human authorized.
3. **FC-R02: restore/promotion coordination.** Reproduce or disprove the bypass of the shared staging lock by `DexieStagingCollectionsStore.restoreCollections()` under concurrent promotion/replace-all; preserve its IndexedDB transaction and epoch CAS and test the exact ordering. Also keep the promotion lock short: an open per-batch human review should not hold it. Do not claim data corruption solely from missing Web Lock participation.

These are source-review dispositions, not a mandate to accept a specific patch. The Architect should authorize narrow corrections and require failing synthetic cases, post-fix tests, review and exact-source native qualification before closing them. Preserve canonical mutation gateway, recovery history, backup proof, explicit approval, durable receipts and no replay of ambiguous commits.

## 2. Newly identified safety or correctness defects

The bilingual numeric and Unicode advisory cases in [A03](reviews/A03-SCIENTIFIC-CORRECTNESS.md) warrant focused synthetic counterexamples before a correction is approved. Numeric punctuation is locale-ambiguous even when the surface is identical; a silent magnitude equivalence would be more consequential than a false lexical advisory miss. Use the smallest numeric interpretation rule that preserves the current `0.05` ↔ `0,05` behavior and original UTF-16 spans. For Turkish comparison keys, preserve canonical expression text and source spans while testing composed/decomposed equivalence and dotless-I controls. Do not present these source-derived risks as runtime-reproduced or as broad G5 scientific validation.

The two panel-local async candidates in [B01](reviews/B01-AI-PANEL-STATE-LIFECYCLE.md) are targeted verification work until mounted deferred-promise tests establish whether stale local review/import results can publish after identity changes. If confirmed, fix their owner boundary separately before moving the relevant view markup.

## 3. Behavior-preserving `AiReviewPanel` refactoring

After high-impact correctness contracts are settled, capture the original panel's missing React integration behavior and differential event traces described in [the test strategy](BEHAVIOR-PRESERVATION-AND-TEST-STRATEGY.md). Then consider the controlled view-only sequence in [the decomposition proposal](AI-REVIEW-PANEL-DECOMPOSITION-PROPOSAL.md): inspector → status → shared field table/application bar → recommendations → scope/provider and packet controls. Preserve all safety checks in the current parent/controller/application modules. Each extraction is a separate diff, test and review checkpoint. The Architect and Owner must approve the candidate design and implementation scope before work starts.

## 4. Other CodeScene-informed maintainability work

Treat historical CodeScene changes as a reason to inspect, not as a direct defect or pinned-head measurement. `ExtractionWorkspace`, `StagingCollectionsWorkspace`, `StagingPromotionAndAiPanel`, `LibraryWorkspace`, `WritingQaWorkspace` and `PhrasebankWorkspace` merit future change-focused review of orchestration and state boundaries. The A04 report identifies direct feature-to-Dexie construction as an incremental seam; move adapter acquisition behind a narrow composition boundary only when an owned workflow is changed and verified. Measure initial load/large list behavior before adding providers, state frameworks or rewrites. Do not optimize to a health score or line target.

## 5. Deferred improvement and future product development

Real manuscripts, live external-provider/account verification, production data readiness (G4), scientific holdout validity (G5), release (G6), DOCX/PDF, generalized NLP and R4 remain separate decisions and gates. Keep user data, unpublished research and credentials outside public documentation and synthetic review fixtures. This roadmap does not dispatch any of them.

## Correctness-first versus characterization-first

Pure correctness-first can close high-impact defects quickly but risks an unrecorded shift in current panel behavior if the same UI path is involved. Broad characterization-first protects refactoring but may delay a safety repair and accidentally freeze unsafe behavior as a passing expectation. Recommended order: **narrow failing synthetic tests for each FC closure condition → narrowly approved correction on current structure → verification and independent review → baseline panel characterization → approved view extraction in small checkpoints → exact-candidate native qualification.** Characterization must specify the safety invariant as well as baseline output; if the baseline violates the invariant, record the expected deliberate change rather than demanding parity with the defect.
