# 06 — Existing capability improvements and consolidation

This catalogue describes future proposals only. It does not authorize product changes. Priorities are qualitative, based on source evidence and user consequence, not measured gains.

## Preserve as designed

| Capability | Disposition | Why |
|---|---|---|
| Canonical v2 and single write gateway | Preserve | Revision/generation/digest-bound operations and transaction checks protect identity and stale-write integrity. No bypass found in reviewed paths. |
| Separate canonical Lexicon, staging, Phrasebank, review queue and semantic index | Preserve | Each has a different authority/lifecycle. A unified “one record” model would blur proposal, rhetorical reference, derived index and approved terminology. |
| Staging original/working/canonical/AI/final layers and opt-in local retention | Preserve | Existing functionality answers both Studio suggestions; it retains who supplied, edited, assessed and selected data. Do not rebuild the workspace/store. |
| Exact source spans, protected notation and conservative Turkish hypotheses | Preserve | Source/evidence preservation and human review are more trustworthy than broad normalization or automatic linguistic inference. |
| Provider consent, packet state, response grounding and local retrieval boundaries | Preserve | Independent review confirmed substantive consent preview, packet progress/recovery and semantic index coverage UI already exist. Improve only after checking the exact current workflow. |
| Lexicon-only header search | Preserve current contract | Search copy and result engine explicitly mean saved terminology. A command palette or Phrasebank federation is not automatically an improvement. |

## Source-grounded improvement catalogue

### TF2-CODEX-I-001 — Lifecycle-consistent Enrichment projection

Fix or explicitly document the Enrichment task projection behavior in **A02-F-001**: inactive expressions are counted in missing-language checks even though Saved Lexicon review filters them. Expected value is a more truthful active-work queue. This is a narrow correctness slice; the review estimates medium impact and high static confidence. Test task filtering and history preservation without deleting records.

### TF2-CODEX-I-002 — Bind promotion receipts to the exact reviewed plan

Resolve **A04-F-001** by checking exact batch identity, generation, payload digest and audit correspondence during receipt reconstruction. This prevents a changed plan from inheriting an earlier operation receipt. Medium integrity impact, high source confidence; synthetic execution has not been performed. Preserve safe same-plan recovery already covered by tests.

### TF2-CODEX-I-003 — Specify Unicode comparison separately from source spans

Address **A06-F-001** only after choosing canonical-equivalence semantics and source boundary mapping. Keep manuscript/source text untouched; include Turkish distinctions, combining marks and symbols. Limited potential false-negative impact; full downstream effect remains unverified.

### TF2-CODEX-I-004 — Improve evidence legibility only after UI validation

A01/A06 suggest identifying exact match, language inference, morphology hypothesis, semantic lead and human/AI evidence at the decision point. Domain contracts already separate these outcomes; no rendered confusion was observed. Start with localized copy/usability research. Avoid a new score, another persistent table column or duplicated inspector.

### TF2-CODEX-I-005 — Improve continuity through valid context handoffs

Home continuation, return-to-run, next-day review and resume-state summaries are opportunities, not existing defects. Use only feature-owned target IDs and lifetime/freshness metadata. Current same-tab/provider state does not prove reload durability. Do not persist manuscript text or provider packets by default.

### TF2-CODEX-I-006 — Measure current local jobs before adding limits or planner UI

The existing performance probe measures completeness and paging but records timing without an enforced budget. Preserve that as an informative signal. A separate repeated mixed-workload benchmark could cover Turkish symbols, longer varied text, semantic index size and staging reconciliation; set budgets only after a controlled baseline and variance analysis. A08 reports no measured performance failure.

### TF2-CODEX-I-007 — Provide an ownership/test map for cross-workspace maintenance

The 720-path inventory is complete but Trail is not useful at this pinned revision. A compact feature → application → domain → adapter → user-visible test map can improve future maintenance if kept current. This should complement, not duplicate, existing contracts and test naming.

## SUG-01 and SUG-02 dispositions

| Input | Status at `a679e7d…` | Action |
|---|---|---|
| **SUG-01:** build `src/features/exchange/StagingCollectionsWorkspace.tsx` for collections | **EXISTING** | File exists and implements collection lifecycle, mapping/import, reconciliation, inspection and recovery; it is integrated with the shared UI and G05 promotion panel. Preserve; do not recreate. Consider optional responsibility extraction only if a concrete ownership or user-flow problem is demonstrated. |
| **SUG-02:** create `src/adapters/storage/staging-collections-store.ts` with Dexie, RAM-only default and opt-in | **EXISTING** | Adapter exists with `termforge-staging-v1`, RAM-only/default mode, explicit saved-local mode, validation and transactional revision checks. The G04 contract defines retention/isolation. Preserve; do not recreate the store/database. |

The A03 reviewer confirmed both paths, the mode switches and store CAS, and found authored unit tests for selective field effects, operation batching and same-plan receipt recovery. Their suggestions are external inputs, not defects in TermForge. A possible capability-aware suggestion generator belongs to the external workflow that produced them; no TermForge feature is inferred.

## Consolidate, simplify, remove, or retain

| Option | Preserve / change | Benefits | Costs or lost affordances | Disposition |
|---|---|---|---|---|
| Full merger of Terminology Review, Enrichment and Inbox | Merge screens and state | Could reduce navigation | Blurs field discovery, AI proposals, human decision, coverage and canonical application; may hide independent retention modes | Reject full state merger; prefer shared status language and explicit transitions |
| Merge Phrasebank into canonical terms | One record/search | Superficially fewer modules | Confuses rhetorical function with concept/synonym/translation identity and canonical backup | Reject; federated search only if clearly typed and justified |
| Replace exact/c-value/source ordering with semantic ranking | One “smart” sort | Could surface related terms | Embedding similarity is not identity or translation; offline/model/cost/index constraints; opaque score | Reject as default; retain separate optional advisory mode |
| Rewrite Staging Collections from Studio prompts | New component and database | Redundant foundation | Duplicates existing files and risks data/contract divergence | Reject; preserve, inspect, selectively improve |
| Document-centric project desk | Combine task context across workspaces | Could support thesis continuity | New project identity, privacy, retention, backup, delete, cross-tab and migration rules | Defer to research/prototype stage only |
| Keep current search as Lexicon lookup | Narrow but explicit | High precision and clear authority | Does not find phrases or route actions | Preserve; test expectations before extension |

## Validation and dependencies

Each proposal needs an isolated synthetic acceptance slice, source/diff boundary review and relevant EN/TR keyboard/accessibility checks. Integrity fixes need deterministic browser storage evidence before broad architecture changes. Continuity or evidence-ledger proposals need owner decisions on identity, retention, rights, backup, export and deletion. Provider or model work needs separate exact consent and live qualification authorization. No tests or UI observation were run in this research.
