# 08 — Prioritized roadmap, traceability and six-cycle review

**Research ID:** TF-RESEARCH-02-CODEX
**Baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Disposition:** Owner decision support only. No implementation or gate authorization.

## Synthesis and priorities

The independent source pass does not support the earlier framing of TermForge as a small lexicon with disconnected add-ons. It is already a multi-workspace, local-first research workbench with separate canonical, staged, phrasebank and review-continuity authorities. Preserve those trust boundaries. The strongest source-confirmed correction candidates are (1) staging receipt recovery can attribute an earlier canonical audit to a changed plan when stable operation IDs are reused, (2) inactive expressions can suppress active-concept enrichment tasks, and (3) Phrasebank folded search still uses default Unicode lowercasing for Turkish. A fourth narrow Unicode edge affects precomposed/decomposed dotted-I keys in an unnormalized caller. None was dynamically reproduced.

### Deduplicated recommendation register

| Priority | ID(s) | Recommendation | Evidence / decision gate | Relative effort and risk |
|---|---|---|---|---|
| P1 | `TF2-CODEX-A04-F-001` | Bind recovered promotion receipts to the exact batch ID, generation, operation identity and planned content digest; reject changed-plan recovery as conflict. | `CONFIRMED-SOURCE` reachable cross-store sequence; not executed. Preserve same-plan crash recovery. | Medium; high integrity value; test transaction/retry permutations first. |
| P1 | `TF2-CODEX-A02-F-001` | Compute EN/TR enrichment coverage from active expressions only, consistent with the saved lexicon projection. | `CONFIRMED-SOURCE`; review task omission is plausible, runtime not exercised. | Small; regression tests for inactive stale form plus active missing language. |
| P1 | `TF2-CODEX-A06-F-002` | Use language-aware Turkish folding for Phrasebank folded query and candidate text, or explicitly constrain/label matching semantics consistently in UI and export. | `CONFIRMED-SOURCE`; exact/folded Turkish coverage absent in tests; export uses same search function. | Small; check EN/TR distinctions and export parity. |
| P2 | `TF2-CODEX-A06-F-001` | Normalize or compare canonical Unicode equivalence in the Turkish surface key at its boundary; preserve original source spans. | `CONFIRMED-SOURCE` helper behavior, caller-dependent impact; no runtime corruption established. | Small/medium; include `İ` versus `I\u0307` and span invariants. |
| P2 | `TF2-CODEX-A03-F-002/F-003` | Close only the remaining recovery/quota/restore collision and cross-tab evidence gaps after checking existing same-plan and selected-field coverage. | `COVERAGE-GAP`; tests already cover same-plan receipt recovery, selected fields and batch grouping. | Medium; do not duplicate the staging implementation. |
| P2 | `TF2-CODEX-A05-R-001` | Before any hosted deployment, threat-model bearer-token exposure and process-local quota assumptions against the actual deployment topology. | Conditional `STATIC-RISK`; no exploit or abuse reproduced. | Depends on deployment decision; do not treat as current confirmed vulnerability. |
| P2 | `TF2-CODEX-A01/A02/A06` | Evaluate a unified, user-controlled evidence/decision continuity view that links source, field decision and provenance without merging their authorities. | `CONCEPTUAL-PROPOSAL`; overlaps existing Inbox, Decision Memory and provenance. Validate retention, deletion and rights first. | Medium/large; defer until user research. |
| P3 | `TF2-CODEX-A07-I-001` | Validate Home continuation and touch-target hypotheses with actual rendered workflows and assistive technology before changing shell. | Static hypothesis only; menu asymmetry may be intentional. | Small research step; no redesign authorization. |
| Preserve | SUG-01, SUG-02; canonical/staging separation; Phrasebank ontology; manual exact promotion | Existing source already provides these. Improve specific shortcomings only. | `CONFIRMED-SOURCE`; no recreation. | No action to recreate. |

The register deliberately excludes historic recommendations whose original defect is resolved in current source or whose proposed scope was unsupported (crosswalk below). Do not promote old effort estimates or claimed benefits into current evidence.

## Historical TF-RESEARCH-01 crosswalk

Status applies to the old claim/recommendation compared with pinned current source. It does not validate earlier tests, runtime claims, or scientific efficacy. The prior source set is `docs/product-research/01-independent-discovery/`.

| Old item | Current disposition | Source-grounded rationale |
|---|---|---|
| F-01 / REC-01 / IDEA-01 extraction stale after own commit and cart | Resolved in inspected source for own-commit reconciliation; multi-op curation exists. | `ExtractionWorkspace` invokes own-commit reconciliation. No live UI run. |
| F-02 / REC-02 protected Turkish expressions skipped | Resolved in current morphology paths; legacy-version behavior remains version-specific. | Current `turkish-morphology.ts` has protected handling in later rule paths. |
| F-03 / REC-03 compound morphology gaps | Superseded by expanded versioned rules, not scientifically qualified. | Current rule tables and oracle tests cover more patterns; no corpus validation. |
| F-04 / REC-04 bilingual QA morphology bridge | Resolved in source for reviewed morphology path; broader recall unknown. | `writing-qa-bilingual.ts` calls Turkish morphology. |
| F-05 / REC-06 editorial Turkish casefold | Resolved in editorial profile path; Phrasebank remains open as new A06-F-002. | `writing-qa-editorial.ts` uses Turkish helper; `phrasebank-discovery.ts` uses default `.toLowerCase()`. |
| F-06 / REC-07 Markdown section segmentation | Resolved in inspected current editor QA path. | `writing-qa-editorial.ts` segments Markdown headings. |
| F-07 / REC-08 concept-coherent limits | Partially addressed; edge cases remain unverified. | Group selection exists, but an oversized group may be sliced to remaining cap; Turkish morphology retains its own cap. |
| F-08 / REC-09 shared-symbol false missing-language | Resolved for pure shared concepts in inspected enrichment and quality logic. | `enrichment-tasks.ts` and `quality-inspector.ts` encode shared handling. |
| F-09 / REC-06 Phrasebank Turkish folded search and n-gram nesting | Partially resolved. N-gram nesting has a token-subsequence check; Turkish folding remains source-confirmed A06-F-002. | `phrasebank-discovery.ts` search and `isStrictTokenSubsequence`. |
| F-10 / REC-09 sort/formula behavior | Resolved in inspected quality-inspector path. | Formula-trigger regex is explicit; targeted source no longer uses locale-dependent sorting there. |
| F-11 / REC-11 canonical schema/lifecycle rigidity | Superseded by canonical v2 and richer reviewed operation contract; not all lifecycle proposals should be assumed necessary. | Current domain and operation contracts. |
| F-12 / REC-05 non-empty restore | Resolved in source by replace/restore path; exact user workflow not observed. | `dexie-library.ts` contains replacement capability. |
| F-13 / REC-11 imported/enriched provenance | Resolved/qualified. Provenance kinds distinguish staged import and reviewed enrichment; null external source is intentional. | `import-planner.ts`, `enrichment-planner.ts`. |
| F-14 / REC-10 phrase session/edit lifecycle and portability | Partially resolved. Persistence and update/archive exist; portable-character bound remains. | `phrasebank-session.ts`; `domain/phrasebank.ts`. Bound is not independently shown defective. |
| F-15 / REC-10 navigation and sibling-search fragmentation | Partially resolved; route catalog/navigation exist, but do not assume every historical sibling-search UX defect is closed without rendered review. | Current locale catalog and shell; see A07. |
| REC-02–04, REC-07–09, REC-11 | Resolved or substantially implemented, subject to scientific/runtime validation as listed above. | Do not reapply prior patches as recommendations. |
| REC-01, REC-05, REC-06, REC-10 | Resolved or narrowed; only Phrasebank folding and unverified usability questions survive. | A01/A05/A06/A07 annexes. |
| REC-12 incremental IndexedDB writes | Deferred/optional engineering optimization; no measured bottleneck established. | Static architecture is not evidence of performance failure. Benchmark first. |
| REC-13 abbreviation and English inflection layer | Still an exploratory proposal; no current defect established. | Requires expert-reviewed corpus and false-positive burden evaluation. |
| REC-14 LaTeX/Pandoc/Quarto exclusions | Still a proposal, only if supported formats and user demand justify complexity. | No format workload evidence collected. |
| REC-15 paragraph aligner and TBX/TMX | Still a proposal; interop rights and round-trip semantics need specification. | Do not assume export/import compatibility. |
| REC-16 G5 holdout benchmark | Not performed here and remains an evidence/qualification requirement, not a code feature to infer as completed. | No corpus or reviewer study used. |
| IDEA-01–03, IDEA-05, IDEA-10, IDEA-11 | Existing or substantially implemented; preserve and test exact contracts. | Extraction, morphology, paired QA, heading segmentation, parser checks and guarded replacement already present. |
| IDEA-04 | Partly superseded by canonical v2; assess remaining lifecycle needs with researchers, do not blindly expand schema. | Current schema already richer than old baseline. |
| IDEA-06 | Deferred exploratory interoperability concept. | Align/export scope requires user, format and rights validation. |
| IDEA-07 | Deferred format-support concept. | Avoid parsing promises without corpus and exact-span qualification. |
| IDEA-08/09 | Partly superseded: shell and route structures exist; shared-session behavior and compliance-strip redesign are not established needs. | Current source and reviewer pass. |
| REJ-01–06 | Preserve as design constraints where still applicable: no unqualified neural morphology, auto-rewrite, automatic canonical promotion, ontology merging, arbitrary regex, or misleading composite score. | These are recommendations to preserve boundaries, not proof every cited old rationale is valid today. |

The historical package contains the detailed old F/REC/IDEA/REJ descriptions. This crosswalk groups recommendations where several mapped to the same resolved finding; it does not reuse old identifiers as new findings.

## Current owner requirements and Studio suggestions

The TF-AI-01 owner requirements and storage/provider contracts were inspected as context, then current source was checked. The table summarizes implementation evidence, not operational acceptance.

| Requirement group | Current-source status | Limitation / follow-up |
|---|---|---|
| AI-01–04 provider modes, account/auth and model configuration | Multiple connection and authorization paths are implemented. | No account entitlement, production transport or provider request was tested. |
| AI-05–11 review orchestration, packet/field decisions and terminal validation | Shared review and strict parsing/grounding boundaries are present. | No live provider behavior; tests do not establish user acceptance or vendor reliability. |
| AI-12–14 saved lexicon review, Inbox/coverage and continuation | Saved review, field coverage and opt-in continuation mechanisms exist. | Browser persistence/reload and actual multi-day continuity not exercised. |
| AI-15–19 packet state, local preanalysis, opt-in persistence, Decision Memory and integrated UX | Source includes consent previews, same-tab progress/retry/unknown states and index freshness/coverage. | Some state is RAM-only; whether this is a defect depends on intended persistence. Decision Memory is advisory. |
| AI-20 native/live qualification | Unverified/not run. | No external calls, live accounts, hosted deployment or native evidence in this pass. |
| ST-01–07 staging requirements | Staging store, validation, opt-in persistence, inspector, selected promotion and batching are present. | A04 receipt attribution concern remains; actual browser storage and recovery are not exercised. |
| SUG-01 / SUG-02 | Existing, not missing. | `StagingCollectionsWorkspace.tsx` and `staging-collections-store.ts` exist; keep no-recreation disposition. |

Exact requirement-level compliance cannot be inferred from declarations or source presence alone. See A03–A05 for contract and component traces.

## Six substantive refinement cycles

1. **Discover and frame.** Initial risk was that the product might be a term database wrapped in AI. Reading the shell, route composition and canonical interfaces showed a fuller local-first workbench. Scope shifted to authority and continuity across nine routes. The 720-file inventory is an auditable denominator, not a claim of complete line-by-line reading. Parallel dispatch preceded inventory completion; this ordering deviation is documented in report 01.
2. **Investigate and trace.** Source-path tracing showed the staging and canonical implementations already exist, contrary to treating the Studio suggestions as missing. Cross-store promotion recovery exposed a conditional changed-plan receipt attribution sequence; reviewers validated its reachability in source while noting no execution. Existing same-plan recovery tests narrow the missing case.
3. **Diverge and reuse.** Broad ideas for a new global search palette, duplicated progress UI and replacing staging were set aside after finding corresponding capabilities. Stronger independent direction became evidence-linked continuity among source, decisions and provenance, with authorities remaining separate.
4. **Challenge and compare.** Adversarial reviewers found consent preview, packet states, index freshness, selected-field promotion and same-plan recovery already covered. These proposals were narrowed to actual reload, retrieval-quality and collision gaps. Turkish Unicode mismatch was narrowed to unnormalized callers; phrasebank folded search was independently found still using default casing.
5. **Refine and make actionable.** Priorities now separate confirmed source traces from hypotheses and validation gaps. Each retained proposal has a future user-visible acceptance condition. Backup-readiness checkbox is an attestation, not cryptographic artifact proof; provider bearer-token/process-quota concern is conditional on deployment topology.
6. **Synthesize and verify.** Duplicate continuity proposals are consolidated; old recommendations are marked resolved, partial, exploratory or preserved; no old ID is promoted as a new finding. Three source-supported issues lead; no architecture rewrite, automatic promotion, data migration or feature authorization follows from this research.

## Strategy alternatives and decision agenda

| Strategy | Sequence | Tradeoff |
|---|---|---|
| A — stabilize current workspaces (recommended first) | Confirm A04 recovery invariant and tests; correct A02 lifecycle coverage; decide Phrasebank casing semantics and test; qualify Unicode normalization. Then collect targeted user/runtime evidence. | Reversible, focused; does not solve all cross-workspace continuity needs. |
| B — selective convergence | After A, validate a context-aware evidence/decision continuity surface and Home continuation with academic editors; prototype only after separate approval and retain authority boundaries. | Potentially reduces task switching; risks clutter and privacy/retention complexity. |
| C — substantial scholarly studio evolution | Only after research: document-centric project workspace, bilingual evidence ledger and standards-based interchange, backed by rights-cleared corpus qualification. | Highest migration, privacy, interoperability and scientific validation cost; not justified by source review alone. |

**Owner decisions (`TF2-D-001`–`004`):** (1) authorize a focused review of A04 receipt-binding semantics; (2) choose Phrasebank folded-search contract (Turkish-aware fold versus exact-only) and whether export must match UI; (3) specify inactive-expression coverage semantics; (4) decide whether continuity/user research is valuable before any consolidation concept proceeds. These are discussion decisions, not implementation approvals.

## Execution and independent review register

Settings below are the settings requested and supplied to the agent dispatch tool; the tool did not provide an independently inspectable model telemetry receipt. All work was read-only with respect to application files.

| Agent identity | Role | Model / reasoning | Result and coverage | Critical review outcome |
|---|---|---|---|---|
| Turing | A01 discover/extraction | GPT-6 Luna / Medium | Annex A01; extraction, ranking, source spans, curation and review. | No confirmed defect; keep improvement proposals conditional. |
| Laplace | A02 lexicon/inbox | GPT-6 Luna / Medium | Annex A02; lexicon lifecycle, enrichment, inbox, memory. | A02-F-001 upheld and precisely scoped. |
| Franklin | A03 staging | GPT-6 Luna / Medium | Annex A03; import, inspector, lifecycle, selected promotion. | Existing test coverage narrowed residual gaps; suggestions are existing. |
| Newton | A04 integrity | GPT-6 Luna / Medium | Annex A04; canonical writes, generation, promotion, backups. | Peirce validated changed-plan recovery concern statically. |
| Banach | A05 AI infrastructure | GPT-6 Luna / Medium | Annex A05; provider modes, consent, packet flow, local search. | Pasteur removed duplicate proposals and kept deployment risk conditional. |
| Mencius | A06 science/language | GPT-6 Luna / Medium | Annex A06; EN/TR QA, Unicode, morphology, Phrasebank. | Heisenberg narrowed Unicode impact; Phrasebank F-002 added after history crosswalk. |
| Noether | A07 product/UX | GPT-6 Luna / Medium | Annex A07; shell, navigation, journey and responsive source. | Halley narrowed touch-target claim to unverified hypothesis. |
| Archimedes | A08 engineering | GPT-6 Luna / Medium | Annex A08; architecture, tests, async, performance and CI. | Leibniz found no basis to claim full source audit or runtime defects. |
| Peirce | Integrity reviewer | GPT-6 Luna / Medium | Fresh review of A03/A04 and storage evidence. | Strengthened A04 finding; narrowed A03 tests and backup-proof language. |
| Pasteur | Provider/privacy reviewer | GPT-6 Luna / Medium | Fresh review of A05 provider and consent traces. | Confirmed source controls; conditional deployment concerns only. |
| Heisenberg | Scientific-language reviewer | GPT-6 Luna / Medium | Fresh review of A06 scientific and Unicode claims. | Narrowed F-001; contextual Phrasebank retrieval already exists. |
| Halley | UX reviewer | GPT-6 Luna / Medium | Fresh review of A07 product assumptions. | Rejected duplicate search/palette proposals absent user evidence. |
| Leibniz | Coverage/factual reviewer | GPT-6 Luna / Medium | Fresh review across all annexes and selected source. | Confirmed limitations, challenged overclaims; reconciled evidence labels. |

The first Heisenberg launch used an incorrect working directory and did not produce research evidence; it was restarted against the isolated pinned checkout. The register counts the completed reviewer identity once. No agent committed, pushed, modified product files, ran tests or contacted providers.

## Evidence limits and final boundary check

All current findings are static source evidence or explicit hypotheses/gaps. No live route/UI, browser persistence, assistive technology, provider, scientific corpus, real manuscript, latency, hosted CI or actual data-loss event was exercised. Report 01 inventories 720 tracked baseline paths; specialist annexes state inspected files and omissions. Future acceptance tests in the reports are proposals only.

Before publication, the coordinator must verify `HEAD` remains the pinned source commit on the dedicated branch, and every changed path is a newly created Markdown report beneath `docs/product-research/02-post-tf-ai-01-codex/`. The isolated checkout is the publication vehicle; the active Lab checkout remains untouched. Publication status is reported only after those checks and push complete.
