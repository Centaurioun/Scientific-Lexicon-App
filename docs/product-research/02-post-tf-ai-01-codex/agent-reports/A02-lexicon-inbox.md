# A02 — Lexicon, enrichment, review continuity and inbox

**Research lane:** `TF2-CODEX-A02-*`
**Checkout:** `/Users/yusuf/.codex/worktrees/tf-research-02/Scientific-Lexicon-App`
**Commit verified:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Scope:** Saved Lexicon, missing-field enrichment, shared AI review coverage and decisions, Review Inbox, Decision Memory advisories, continuity/retrieval, duplicate and homonym behavior.
**Evidence boundary:** Static source and existing test inspection only. No runtime, AI/provider, real-data, external-service or test execution. Trail graph was not available (`trail map` reported “no graph”); `trail build` was not run because it writes generated cache outside the sole authorized report. Report is partial lane research, not a product-wide audit or release qualification.

## Findings

### TF2-CODEX-A02-F-001 — Enrichment task discovery counts inactive expressions as present forms

- **Category:** Defect / task discovery correctness. **Affected job:** Find active concepts that need EN/TR completion or review.
- **Severity:** Medium (can hide a real missing-form task and can surface retired forms as current context). **Confidence:** High for the narrow source behavior; no runtime reproduction.
- **Evidence:** `CONFIRMED-SOURCE`.
- **Expected:** Only active expressions attached to an active concept should satisfy language-presence checks and appear as the task's current expressions.
- **Actual:** `discoverMissingFieldTasks` parses the snapshot, indexes every `validSnapshot.expressions` row, and later computes `hasEn` / `hasTr` across that unfiltered list. The function does not test either expression or concept lifecycle in the indexing loop (`src/application/enrichment-tasks.ts`, `discoverMissingFieldTasks`, lines 85–143). The adjacent Saved Lexicon review projector explicitly filters `expr.lifecycleStatus !== 'active'` at `src/application/saved-lexicon-review.ts`, `projectSavedLexiconReviewTargets`, lines 188–201, so this appears to be inconsistent scope semantics rather than an established policy.
- **Minimal trace:** A valid active concept has one inactive English expression and no active English expression. The index includes the inactive row; `hasEn` becomes true, so `missing-en` is omitted. Likewise, inactive forms remain in `candidate.expressions`.
- **Root cause:** The enrichment projector builds its index over all expressions without lifecycle filtering. Whether inactive concepts are separately filtered later in the function should be preserved and checked when fixing; the defect here is specifically the expression-level omission.
- **Remedy options:** (1) Targeted: index only active expressions belonging to active concepts, matching the saved-review projection. (2) Structural: share a lifecycle-aware snapshot projection utility across enrichment and saved review, while keeping each feature's field semantics explicit. (3) No change only if inactive records are intentionally considered present evidence; that would require clear user-facing explanation and contract evidence, which this source does not supply.
- **Future acceptance tests:** Active concept + inactive EN + no active EN => `missing-en` and no inactive expression in the selected task context; repeat for TR. Inactive concept with active forms => no task. Active expression continues to count. Include archived/merged lifecycle combinations and Turkish/symbol forms. Run unit tests and an isolated IndexedDB workflow only after separately authorized implementation.
- **Risk/tradeoff:** Filtering can reveal more tasks; a large existing library may appear to have an increased backlog. It must not delete or rewrite historical expressions.

### TF2-CODEX-A02-I-001 — Make field coverage and “complete” status explainable at the target level

- **Category:** Existing capability improvement / simplification. **Affected job:** Resume review without repeating work and understand what remains.
- **Evidence:** `CONFIRMED-SOURCE` for data model and coverage conditions; usability effect is a `STATIC-RISK / HYPOTHESIS` because UI was not exercised.
- **Current mechanism:** Shared evaluations store requested, covered and uncovered fields and an `isFullyFieldCovered` signal; the Inbox contract carries these plus queue and canonical-application states (`src/domain/shared-terminology-review.ts`, `SharedReviewTargetEvaluation`, lines 145–176; `src/domain/review-inbox-persistence.ts`, `PersistedReviewCoverageReceipt`, lines 76–108). `buildCoverageIndexFromInbox` deliberately excludes a target unless generation, full coverage, and current content digest match (`src/application/review-inbox.ts`, lines 656–705). This is a strong continuity invariant.
- **Opportunity:** Present a compact target ledger such as `Term — Definition: reviewed / TR form: not covered / Human decisions: 1 pending / Canonical: not applied`, with a short reason when a prior review no longer counts (content changed, generation changed, partial provider coverage, result not retained). Keep AI coverage, human decision, and canonical commit as distinct axes; avoid a single green “done” marker.
- **Alternatives:** Keep current dense filters and teach them; add a small progressive summary above existing filters; or consolidate queue and proposal filters into task views. Recommend the progressive summary first, preserving detailed controls for expert users.
- **Tradeoff:** Additional labels and status logic can increase visual density; test translated EN/TR copy, keyboard navigation, and screen-reader announcements. Do not imply scientific validation from coverage.
- **Future acceptance:** Synthetic states for fully covered/unreviewed, partial coverage, edited target stale, retained proposal awaiting human action, approved-but-unapplied, partial commit, committed, and result-not-retained must be distinguishable and correctly resumable after reload under each opt-in persistence mode.

### TF2-CODEX-A02-I-002 — Treat Decision Memory as scoped precedent, with inspectable basis

- **Category:** Existing capability improvement; preserve core advisory behavior. **Evidence:** `CONFIRMED-SOURCE` for advisory type and call sites; product usability hypothesis remains unverified.
- **Current behavior:** Saved review projection requests a scoped advisory using surface, language, subject fields and concept identity (`src/application/saved-lexicon-review.ts`, lines 288–295; later proposal projection around lines 975–1072). Shared field proposals carry `decisionMemoryAdvisory` as optional metadata (`src/domain/shared-terminology-review.ts`, `DecisionMemoryAdvisoryMatch`, lines 91–98). Panel renders advisory note and scope summary at `src/features/library/SavedLexiconAiReviewPanel.tsx`, around line 2294. The contract describes this as advisory, never automatic acceptance/rejection (`saved-lexicon-review.ts`, lines 859–867).
- **Recommendation:** Preserve the non-authoritative, inspectable advisory. Improve it so a reviewer can see the matched decision's scope dimensions and provenance, distinguish exact from broad match, and dismiss or correct a stale/overgeneralized precedent without changing the underlying historical decision silently. Keep independent concepts/homonyms from inheriting a precedent solely because they share a surface.
- **Alternatives:** (a) Current inline note, lower complexity; (b) expandable “why this appeared” provenance, recommended; (c) automatic application, reject because it would conflate precedent with current scientific judgment.
- **Tradeoff:** Showing more decision context may reveal sensitive user rationale; keep it local, access-controlled by the same application boundary, and avoid adding provider transmission. A changed scope model requires migration and review of existing decisions.
- **Future acceptance:** Same surface in distinct domains, Turkish dotted/dotless-I forms, different language/role, and multiple homonym concepts produce advisory only when explicit matching scope permits it; each rendered match exposes a stable decision ID and reason; no advisory changes a field decision or canonical data.

### TF2-CODEX-A02-I-003 — Preserve expression-level duplicate safeguards; improve reviewer context for homonyms

- **Category:** Existing capability improvement / retain. **Evidence:** `CONFIRMED-SOURCE`.
- **Current behavior:** Duplicate key preserves scientific symbols and Turkish casing; Turkish ordinary words use locale-aware lowercasing (`src/domain/duplicate-policy.ts`, `computeConservativeDuplicateKey`, lines 92–130). Preflight distinguishes inactive lifecycle, exact, safe case variants, same-concept duplicates and reviewed distinct homonyms (`evaluateCandidateDuplicatePreflight`, lines 164–243 and 283–389). Saved review computes surface siblings and duplicate cluster flags separately (`src/application/saved-lexicon-review.ts`, lines 211–217, 278–315).
- **Recommendation:** Retain blocking exact-duplicate and explicit-rationale homonym override. When showing a warning, make the user compare definition, subject field, language, role, assertion/protection and lifecycle side by side. Never collapse `PD`-like abbreviations or symbols based on surface similarity alone. The current fields establish a safe foundation; full interaction quality was not observed.
- **Options:** Keep existing controls; add a focused comparison drawer; or auto-merge same-surface rows, reject the latter due to homonym risk and irreversible identity loss.
- **Future acceptance:** `PD` across distinct concepts, `p53`/`P53`, `Co`/`CO`, Turkish `I/İ/ı/i`, inactive matches, protected forms, and same-concept case variants retain distinct expected dispositions. Verify audit records contain the reviewed rationale and stale generation/revision prevents an old override.

### TF2-CODEX-A02-N-001 — A “knowledge return path” from reading/review to reusable lexicon entries

- **Category:** New opportunity (conceptual). **Evidence:** `CONCEPTUAL-PROPOSAL`; no implementation claim.
- **Scenario:** An editor encounters a term in a paper, records exact source and local context, reviews a bilingual concept, then later retrieves that evidence while editing a manuscript. Today's inspected Saved Lexicon review packet is intentionally minimized to concept metadata and requested fields, with no raw Discover manuscript text or invented span (`src/application/saved-lexicon-review.ts`, packet plan comment and construction, lines 529–606). This protects privacy and avoids false provenance; it also means saved-term review and source-context evidence are separate.
- **Proposal:** Add an explicitly user-authored, optional evidence pointer (source identifier, exact quote span only when rights permit, capture date, and verification status) linked to expression or assertion. Keep it out of AI packets by default. Provide a “review evidence” transition from a term to its source locator and back to the canonical concept; support a local-only note if no external source is retained.
- **Alternatives:** No new evidence layer (lowest complexity); link to existing source registry when semantically sufficient; or embed full papers, rejected absent separate rights/storage authorization.
- **Tradeoff:** Provenance can improve scholarly reuse, but source licenses, quote limits, private manuscript handling, retention, migration, backup and export need explicit policy. A citation pointer is not verification, and AI-generated definitions must remain distinguishable from literature-backed assertions.
- **Future validation:** Interview bilingual scientific editors; synthetic scenario with a source locator, corrected translation, conflicting sources, deleted source, and rights-restricted quote. Measure whether users can retrieve the reason for a term decision without making the source text part of provider requests.

## Improvement and consolidation decisions

| Capability | Disposition | Evidence and rationale |
|---|---|---|
| Saved Lexicon AI review | Preserve, clarify status semantics | Field-level evaluations, abstention/coverage and review/canonical states are explicit in shared model. No runtime UX validation. |
| Enrichment | Target lifecycle bug; keep deterministic discovery | Bounded read-only task pagination (50 max) and non-certainty notice are documented in `src/application/enrichment-tasks.ts`, lines 12–13, 78–100. |
| Review Inbox | Preserve as continuity layer | Default RAM-only and explicit opt-in durable modes are stated in `src/domain/review-inbox-persistence.ts`, lines 11–29; receipt model separates coverage from commit. Storage behavior not runtime-verified here. |
| Decision Memory | Preserve advisory-only | Explicit contract and field-level representation; avoid auto-transfer across concepts. |
| Duplicate/homonym policy | Preserve conservative matching | Language/symbol-aware duplicate keys and reviewed override are source-confirmed. |
| Cross-workspace convergence | Defer broad merger | Saved Lexicon, missing-field Enrichment and Inbox carry different jobs and trust states. A single mega-screen risks mixing authoritative canonical data, advisory proposal, coverage, and commit. Improve navigation and shared status vocabulary first. |

## Six-cycle reconsideration record

1. **Discover and frame:** Initially treated the assignment's “review coverage” language as likely a feature gap. Source established the system already tracks full/partial field coverage and target freshness, so I reframed the likely opportunity as status explainability rather than adding another queue.
2. **Investigate:** A first pass at enrichment looked like a plausible parallel of saved review. Comparing lifecycle handling changed the assessment: the enrichment index does not exclude inactive expressions while Saved Lexicon projection does. Raised F-001 as a source-confirmed narrow defect, not a broad claim that enrichment is unreliable.
3. **Diverge:** Considered combining Saved Lexicon, Enrichment, and Inbox into one review workspace. Their distinct authoritative, task-discovery, and continuity states argue against full consolidation. Recommend shared status language and transitions, not merged state ownership.
4. **Challenge:** Tested the tempting “same surface means duplicate” assumption against Turkish casing, biomedical symbols, abbreviations and homonyms. Existing conservative policy already preserves these distinctions; no change to matching is recommended without evidence. Instead, improve human comparison context.
5. **Refine:** Decision Memory could appear to be duplicated review data. The source explicitly calls it advisory and stores it separately from human decisions, so retain the separation. Proposed inspectable basis and scope rather than auto-acceptance.
6. **Synthesize:** Final priorities are (1) verify/fix lifecycle-aware enrichment projection, (2) clarify multi-axis Inbox status and stale reasons, (3) preserve scoped advisory and duplicate protections, and (4) investigate a rights-aware source return path. No provider, science, performance or user-value qualification is claimed.

## Coverage and limitations

- Directly inspected: `src/application/saved-lexicon-review.ts` (projection, packet planning and evaluation construction excerpts); `src/application/enrichment-tasks.ts` (discovery); `src/application/review-inbox.ts` (continuation, freshness reconciliation and coverage index excerpts); `src/domain/shared-terminology-review.ts`; `src/domain/review-inbox-persistence.ts`; `src/domain/duplicate-policy.ts`; `src/features/library/LibraryWorkspace.tsx`; `src/features/library/SavedLexiconAiReviewPanel.tsx`; `src/features/enrichment/EnrichmentWorkspace.tsx`; `src/features/review-inbox/ReviewInboxProvider.tsx`.
- Located but did not execute: `tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts`, `tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts`, `tests/unit/enrichment-tasks.test.ts`, `tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts`, `tests/e2e/s4-enrichment-review.spec.ts`. Test names and assertions were selectively searched; this report does not claim a test pass.
- Not inspected comprehensively: all feature UI/control paths, repository/schema persistence internals, exact Decision Memory matcher implementation, retrieval/index algorithms, all test bodies, accessibility behavior, route interactions, current runtime, scale/performance, provider execution, and historical report crosswalk. No isolated preview was used.
- HEAD was verified with `git rev-parse HEAD`. Initial `git status --short` produced no changes. Only the authorized report path was written by this lane; no final whole-tree digest comparison was run. No application files, tests, configs, or Trail cache were modified.

## Follow-up validation plan (proposal only)

1. Add unit regressions for inactive EN/TR expression filtering and active/inactive concept lifecycle combinations.
2. Exercise Inbox reload/resume with synthetic partial/full coverage, digest changes, pending edits, receipts-only mode, and multi-tab clear/mode changes in isolated browser storage.
3. Validate keyboard/screen-reader and EN/TR explanations for coverage, human decision, outdatedness, and canonical application independently.
4. Compare target discovery and pagination on synthetic small and large libraries; record timings and memory in a safe local harness only after separate authorization.
5. Conduct expert bilingual terminology review on a rights-cleared stratified sample before claiming scientific quality or benefit.
