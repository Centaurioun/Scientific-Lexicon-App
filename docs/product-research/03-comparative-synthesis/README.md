# TF-RESEARCH-03 — Architect comparative research synthesis

**Date:** 2026-12-08 | **Status:** Published comparative decision support; no implementation authorization.
**Project:** TermForge / Scientific-Lexicon-App
**Common source baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Main before this synthesis:** `bbb636489f98e153eb4445af6c5bf260da2123cc`

## Executive conclusion

TermForge has reached the point where the limiting factor is no longer the absence of AI review features. It is the ability to prove that an exact scientific field decision survives selection, provider transport, review, human approval, canonical application, and recovery without changing its meaning or being falsely reported as committed. The current architecture has valuable trust boundaries, and the three reports provide complementary evidence. None supplies fresh runtime or scientific qualification.

The correct response is neither a wholesale rewrite nor immediate execution of Studio's entire roadmap. Use a bounded integrity pass, then a measured usability and continuity pass, followed by optional research into the strongest new capabilities.

### Key decisions recommended by the Architect

1. **Highest priority: exact operation ownership and authorization.** Address promotion/Inbox receipt attribution, approved-plan digest, silent rebase/approval, collection mode transition and related stale-state risks. Preserve canonical CAS and existing same-plan recovery. Do not conflate receipt integrity with an atomic canonical transaction defect.
2. **Make provider completion, scope and outcome truthful.** Re-evaluate abandoned SIWC sign-in, callback destination, Gemini truncated response recovery, OpenAI API output parsing, oversized packet handling and distinct unknown/failed accounting. Preserve authorized modes, exact serialized consent and no implicit retry or fallback. The historical live Discover timeout remains a separate unresolved operational question, not a proven consequence of context size.
3. **Protect scientific meaning.** Correct lifecycle-aware missing-language coverage, Turkish advisory folding and identified scientific-notation guard gaps with precise negative controls. Keep original UTF-16 spans and separate comparison keys. Do not impose a simplistic universal symbol transformation or call synthetic engineering tests scientific proof.
4. **Simplify the product without merging authority.** Pilot a shared field-review presentation and contextual return/continue links across existing workspaces. Preserve nine routes until user journeys justify navigation changes. No forced five-hub redesign, duplicated store, forced cloud login or automatic AI promotion.
5. **Long-term vision: a local-first bilingual scientific language workbench with evidence continuity.** Evidence-linked terminology dossiers, manuscript-to-lexicon-to-writing continuity and cross-manuscript terminology drift analysis are more distinctive than a generic chatbot. Start with links and existing records; do not create another persistent scientific database without a justified retention design.
6. **Enable useful real-world formats only by their actual gates.** Bounded real CSV/TSV staging is an important workflow bottleneck but currently intentionally restricted. DOCX/PDF, TBX/TMX and corpus acquisition need separate qualification and rights/security decisions. Do not unlock via recovery, fixtures or a digest alone.

## What the three published streams establish

**Research provenance correction (Owner clarification):** Four executions are represented by the three directories below. The ChatGPT-prompt stream includes the unintended Codex run (nine initial reports at `68aebc05e153ccaab45416097e60ff585526207e`) and actual ChatGPT continuation (three additional reports at `cfe64d3a6a1a5be3abf4d695ced30d71c0273f08`). The latter commit adds only the annexes and preserves the original reports. All 12 were already included in this synthesis. Attribution follows the Owner's clarification; Git proves the document history, not the model identity. The 39-file evidence corpus and technical dispositions are unchanged.

| Stream | Exact head | New reports | Assessment |
|---|---|---:|---|
| Google AI Studio | [`bbb6364`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/bbb636489f98e153eb4445af6c5bf260da2123cc) | 9 | Broad 24 finding groups, 18 improvements, 12 opportunities; useful but some overclaims and untested design assumptions |
| Codex parallel | [`d28726c`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/d28726c0987936e4d9514b12d454b53e0106c590) | 18 | Eight specialist lanes and five reviewer identities reported; strong narrow findings and adversarial corrections; not exhaustive line audit |
| ChatGPT-prompt stream (Codex initial pass + ChatGPT continuation) | [`cfe64d3`](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/cfe64d3a6a1a5be3abf4d695ced30d71c0273f08) | 12 | 13 findings/risks across original nine and three continuation annexes; explicit PARTIAL; valuable targeted integrity traces |

All 39 research files were retrieved for comparative inspection of their report structure, finding registers, relevant passages, annex summaries, crosswalks and proposal catalogues. The selected high-impact assertions were checked again against actual pinned source. This is a comprehensive comparative *research synthesis*, not a claim that every line of the 39 reports or all 720 product files was independently re-audited. No additional live provider, browser, benchmark, tests or scientific holdout were run by the Architect. See the exact scope and confidence levels in report 01.

### Important disagreements resolved

- **Studio F-003:** the asserted use of session-selected model instead of the validated request model is contradicted by current ChatGPT route and SIWC outbound body. The synthetic test does mutate selectedModelId; model-selection UX/state contract still deserves a targeted check. Do not implement an unnecessary equality gate without deciding whether model selection is session-global or request-scoped.
- **Studio F-018:** Markdown all-sections segmentation is already implemented in writing-qa-editorial.ts. The full assertion that it is absent is rejected; verify variants and stale disclosure instead.
- **Studio F-008 vs Codex A03:** a checkbox is not a verified backup. However, whether backup is mandatory for a particular additive promotion depends on the approved operation policy. The generic gateway is not shown to bypass canonical transactions. Approval drift is a separate, stronger problem.
- **Studio F-013 vs actual guard:** separate IndexedDB reads are real, but current staging corruption purge checks store epoch/mode and revalidates row/header identity. Do not assert demonstrated cross-tab data destruction from torn reads. The ChatGPT continuation's unguarded saved-mode replacement trace is a more direct destructive path and needs priority.
- **Studio's 5-hub/large refactor and numeric speedup claims:** design concepts and estimated complexity, not measured user benefit. Prefer reversible targeted convergence with acceptance oracles.

## Reports

- [01 — Sources, reliability and comparative method](01-sources-and-evidence-quality.md)
- [02 — Deduplicated technical findings and adjudication](02-consolidated-findings-and-adjudication.md)
- [03 — Product improvements, simplification and new opportunities](03-product-strategy-and-opportunity-portfolio.md)
- [04 — Proposed work sequence, acceptance tests and six-cycle critical review](04-prioritized-roadmap-and-six-cycle-review.md)

Original studies stay on their existing refs; their IDs and dissent remain traceable. No source changes, merging of research branches, gate changes or implementation dispatch is part of this synthesis. Do not construe prioritization as approval to start coding.


## Antigravity addendum — final research delta (2026-12-08)

[05 — Antigravity delta, verifier adjudication and revised priorities](05-antigravity-delta-and-verifier-adjudication.md) extends the original comparative synthesis with 14 further research Markdown files (53 total across four report directories / five reported executions). Exact common source is unchanged. The published AG package lacks its referenced AI-provider annex; treat the scope as partial. One new materially significant source-confirmed gap, **SYN-F25: existing verification assertion revocation omitted from the Dexie durable update path**, joins R1 as the first targeted integrity slice. Other findings refine existing recommendations; no new general audit or broad rewrite is recommended. The original 39-file corpus statistics and source-attribution correction above describe the earlier synthesis snapshot, not an updated total. No implementation has been authorized.


**Annex-05 follow-up (2026-12-08):** Antigravity subsequently published its missing AI-provider annex at `0da5d7cd8e311de68631fbdbaf758198615a4b6e`. All 15 indexed research documents now exist, for **54 total** across the five reported executions; the complete Git-tree comparison confirms no application changes. See [addendum §8](05-antigravity-delta-and-verifier-adjudication.md#8-subsequent-annex-05-delivery-and-bounded-closure-review--2026-12-08) for the bounded source review and corrected publication status. This closes the missing-document gap, not the prior independent-verification or runtime-coverage gaps. Provider quota/loopback findings are conditional or intentional constraints; the sanitized diagnostic opportunity refines R2. R1/SYN-F25 priority is unchanged.
