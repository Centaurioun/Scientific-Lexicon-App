# TermForge independent product research — ChatGPT stream

**Assignment:** TF-RESEARCH-02  
**Research stream:** ChatGPT, independent from Google AI Studio’s current investigation  
**Review baseline:** [a679e7d9d2fe3840757f53520d4765db0b36d85c](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/README.md)  
**Tree:** 20754a442948bc9dc6e83c3180282eec3eedc28a  
**Status:** PARTIAL — pinned-source and historical-document review completed for the inspected slices; full file-level source/test audit and live product validation remain incomplete.  
**Prepared:** 2026-12-08

## Executive synthesis

This stream reviewed the public GitHub repository directly at the user-pinned commit, not a Google AI Studio workspace. The commit is the research-dispatch commit whose parent is 68eed47ce406ea56b478a92948e5590624297053. No claim is made about unpublished Studio changes. The repository tree contains 720 blobs: 251 under src/, 205 tests/, 245 docs/, and 3 scripts/. The actual route list contains nine pages. A fresh Actions run for the exact pinned commit (run 48018745985) concluded successfully; that is CI evidence, not live provider, scientific, accessibility, or user acceptance.

The strongest newly traced issue is in staging promotion recovery. Identical source rows in separate staging collections receive the same rowId. Enrichment op IDs are based on canonical target, rowId, and field kind without collection identity. Recovery accepts a planned batch when all of its op IDs appear in canonical audit, without verifying that the audit entries belong to that batch or carry the same payload. A second collection can therefore plausibly receive a recovery receipt for another collection’s commit. This is CONFIRMED-SOURCE as a reachable identity/predicate mismatch, not runtime reproduced. See TF2-CGPT-F-001.

A smaller source-confirmed language usability gap remains: optional Phrasebank advisory case folding uses generic toLowerCase for Turkish-tagged text, rather than the Turkish-aware I→ı and İ→i mapping already implemented by the Turkish tokenizer. Writing QA also has English-only paired-section labels, instructions, and aria labels while the application has an EN/TR locale. See TF2-CGPT-F-002 and TF2-CGPT-F-003.

Several product strengths should be preserved: exact human-bound AI dispatch context; explicit separation of canonical, staged, and session-only data; source-preserving deterministic extraction; Turkish-specific casing; bounded retrieval with separate exact, lexical, and dense evidence; clear disclosure that writing QA is advisory and does not score scientific correctness. The source review did not establish an exploitable defect in the inspected authentication/transport paths. Live readiness remains unknown.

The central strategic opportunity is workflow continuity: connect a document’s source passages, candidate decisions, concept records, phrase choices, and QA findings as a navigable research session while keeping each authority and persistence boundary distinct. This is a proposal, not an implementation direction.

## Findings and decisions

| ID | Class | Priority | Disposition |
|---|---|---:|---|
| TF2-CGPT-F-001 | Defect candidate: staging recovery attribution | High | Validate and remediate before real-data admission; add a cross-collection regression case |
| TF2-CGPT-F-002 | Language behavior: Phrasebank Turkish advisory fold | Low | Make optional folded lookup language-aware; exact search remains the default |
| TF2-CGPT-F-003 | EN/TR Writing QA localization gap | Low | Localize labels, instructions, number formatting, and accessible names |
| TF2-CGPT-F-004 | Route-map documentation mismatch | Low | README says eight routes and omits Settings; correct only in a separately authorized docs task |
| TF2-CGPT-I-001 | Document-centered workflow continuity | Medium | Test as a prototype/participatory design question after high-risk integrity work |
| TF2-CGPT-I-002 | Progressive Data Management task entry | Medium | Simplify labels and explain canonical import versus staging without merging authority |
| TF2-CGPT-N-001 | Evidence-linked term dossier | Exploratory | Explore rights-cleared scholarly evidence and user-controlled citation capture |
| TF2-CGPT-N-002 | Research session continuity | Exploratory | Connect read → curate → write → review with explicit local retention boundaries |

## Recommended future strategy

1. **Integrity-first stabilization:** establish exact promotion identity, batch/audit membership and deterministic recovery; cover cross-collection collision and crash boundaries with synthetic tests; independently qualify before any real-data gate changes.
2. **Targeted workflow refinement:** resolve the verified language gaps, audit current Owner requirements against exact source behavior, and run synthetic-to-expert task evaluations for the high-volume curator and translator.
3. **Product-direction decision:** compare the current route model plus contextual continuity, selective convergence, and a more document-centered session model. Retain separate canonical lexicon, staging, phrasebank, and advisory authorities unless user research demonstrates a safe alternative.

This ordering is a proposal only. No implementation or gate promotion is authorized by these reports.

## Contents

- [01 — Product, architecture, and coverage](01-current-product-codebase-and-coverage.md)
- [02 — Defects, root causes, remediation](02-defects-root-causes-and-remediation.md)
- [03 — UX and user journeys](03-ux-ui-and-user-journeys.md)
- [04 — Architecture, performance, security, integrity](04-architecture-performance-security-and-data-integrity.md)
- [05 — Scientific language, NLP, and AI](05-scientific-language-nlp-and-ai-quality.md)
- [06 — Existing capability improvements and consolidation](06-existing-capability-improvements-and-consolidation.md)
- [07 — New product opportunities and alternatives](07-new-product-opportunities-and-alternatives.md)
- [08 — Prioritized roadmap, historical traceability, and six-cycle review](08-prioritized-roadmap-traceability-and-six-cycle-review.md)

## Scope and evidence limits

The local checkout at task start was Scientific-Lexicon-Lab at 8bd9430bf1c980d195e1c8ceb64209c985108ab1, with existing changes to .gitignore and AGENTS.md and untracked .claude/ and .ignore. It is a different repository. It was not changed or used as product evidence. All current product source references below point to the pinned GitHub repository and commit.

GitHub read/write tools and repository metadata were available. No Studio workspace, browser preview, isolated IndexedDB, local runtime, browser profile, credentials, owner data, provider calls, external scientific corpus, or live UI was accessed. No tests were run. Existing source, selected tests and CI records are evidence of implementation/engineering checks only. Responsive layout, keyboard/screen-reader behavior, real workload performance, external AI latency, provider/account entitlement, and scientific quality remain unobserved.

The complete source/test denominator is known, but not every one of the 251 source files, 205 tests, and 245 documents was read. The coverage ledger and remaining areas are explicit in report 01. This package must be treated as a substantial partial research pass, not a complete full-product audit.