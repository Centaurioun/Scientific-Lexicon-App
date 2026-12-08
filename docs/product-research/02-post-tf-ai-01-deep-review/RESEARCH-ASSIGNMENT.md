# TermForge — Post-TF-AI-01 independent full-product audit and evolution research

**Assignment ID:** TF-RESEARCH-02
**Dispatch date:** 2026-12-08
**Authority:** Owner-authorized analysis and new Markdown research only. No application implementation, repair, refactor, migration, deployment, data admission or release authorization.
**Repository:** Centaurioun/Scientific-Lexicon-App
**Output directory:** `docs/product-research/02-post-tf-ai-01-deep-review/`
**Execution environment:** the actual latest Google AI Studio TermForge workspace, including any completed G05 closure corrections that are present locally. Do not downgrade the workspace to an older commit just to match a reference.
**Published reference when assigned:** `68eed47ce406ea56b478a92948e5590624297053` (G05 source published; final correction/qualification status must be established separately). G03 run 48003801308 and G04 run 48007719057 succeeded; G05 run 48016264970 was still in progress when observed. These are historical reference facts, not proof about the imported workspace or its latest changes.

## 1. Mission — independent, critical and creative

Act as an independent multidisciplinary product research team: academic researcher, thesis author, scientific editor and EN/TR translator, terminologist, lexicographer, computational linguist, HCI/accessibility specialist, software architect, security/privacy and data-integrity reviewer, QA/performance engineer and product strategist.

Study the **entire present product from first principles**, not merely the G05 diff, earlier TODOs, or recent agent summaries. TermForge is a scientific and academic language intelligence workbench, not just a terminology database or an AI chat interface. Evaluate whether it genuinely helps people discover, understand, curate, retrieve and reuse scientific terminology and scholarly language in their real work. The primary owner is an academic editor working with bilingual scientific language; biomedical and dental/periodontal examples are useful, but do not artificially restrict the product to one domain.

The research must produce three clearly separated classes of outcome:

1. **DEFECTS / PROBLEMS:** established failures, correctness/security/data-integrity problems, workflow blockers, misleading behavior, regressions and evidence-backed causes. Provide specific proposed remedies and validation plans, not implemented fixes.
2. **IMPROVEMENTS:** meaningful improvements to existing capabilities, UX, information architecture, efficiency, algorithms, design, accessibility, scientific reliability, workflow continuity, maintainability and architecture. Include simplification, consolidation, removal, replacement, and retaining the status quo when preferable.
3. **NEW OPPORTUNITIES:** genuinely independent new features, product concepts, user journeys and longer-term strategic directions. Explore beyond the current roadmap. Do not limit creativity to pre-existing suggestions or routes.

Distinguish these from intentional restrictions, missing evidence, environment/tooling limitations, speculative risks, and features that already exist. Do not manufacture bugs or ideas to meet a quota. Passing tests do not prove absence of defects, meaningful user value, scientific validity or live provider readiness. Conversely, large files, complex implementations or unfamiliar design do not establish defects by themselves.

The Owner wants challenging ideas and technically precise alternatives, including ideas the Owner and earlier architects have not considered. Be willing to conclude that something should be removed, consolidated, simplified, or left alone. A product improvement may be a substantially better experience with fewer features, not more buttons.

## 2. Absolute change and execution boundary

This is a separate documentation-only research task, not G06, and not continuation of the G05 correction prompt. Any previous active implementation instructions in AGENTS.md, task registers or chat are historical or separately authorized work for purposes of this research session. Read their constraints, but do not execute their implementation tasks.

You may create only the nine **new research Markdown reports** specified in Section 10, plus additional new Markdown annexes inside the output directory if genuinely required for readability or complete evidence. Preserve this assignment and the Architect preparation document unchanged. Do not overwrite or delete earlier research or existing documentation.

**Never create, modify, replace, refactor, fix, format, regenerate or delete application code or non-report files.** This includes:
- all src files, UI components, styles, API routes, data schemas and storage adapters;
- tests, fixtures, scripts, generated files such as next-env.d.ts, configuration, package.json, package-lock.json, CI and dependencies;
- AGENTS.md, README.md outside the authorized report directory, project handoff, delivery registers, contracts and all historical docs;
- assets, screenshots, binary files, prototypes, executable mockups, temporary test harnesses, patches, new branches, commits, auto-sync, deploy, push or merge.

You may write **unlimited relevant conceptual code examples inside the Markdown reports**, including pseudocode, proposed types/interfaces, SQL-like schema sketches, source quotations, example patches/diffs, future tests, Mermaid diagrams, decision tables, ASCII wireframes and algorithms. Clearly label these as proposed/not executed. Never apply them to the application.

Inspect existing first-party code, tests, configuration, documentation, available existing preview and safe synthetic evidence. Existing read-only checks may be used only when known not to modify tracked files, generate product artifacts, install packages, alter owner state, send data, or require a new environment. Do not run build/dev/format commands that mutate tracked or generated source; prefer existing logs and safe inspection. Do not create scripts to facilitate research. Do not use automatic fix tools. Do not start a new live provider connection.

Use only isolated synthetic examples and isolated preview state that can be safely discarded, and only if isolation is verifiable. Never use the Owner's real library, browser profile, manuscript, account, credentials, .env values, personal data, research files, saved collections or connected apps. No real external AI request, API usage, paid usage, external embedding, telemetry, model download, network transmission of scientific text, or external corpus acquisition. No new external comparative web research is required or authorized in this pass; existing references can be discussed, and future external research questions can be proposed. Do not infer current vendor capabilities, licensing or clinical validity from memory.

If isolated runtime or safe tooling is unavailable, continue static analysis and mark observed behavior as unverified. Never modify code to make an investigation possible. Existing disabled gates and caller authorization remain unchanged. G1 file-format qualification, G4 real-data readiness, G5 independent scientific validation and G6 release authorization are not promoted by this task. You may critique these policies and propose future alternatives in the reports with explicit prerequisites, risks and authorization requirements.

At the start, establish an inventory and hashes/diff/status for all available existing tracked first-party files (including already dirty/unpublished changes), excluding only declared generated/vendor directories. If Git is not exposed, record file inventory and use available non-mutating hash capability. Preserve the starting dirty state. At the end compare exact evidence, verify only authorized new Markdown exists, and report limitations. If accidental mutation occurs, stop that action, disclose it, and restore only the known accidental change when safe without resetting unrelated work. Do not claim byte identity or zero modifications beyond what was verified. If the workspace already has unsynced changes, do not fetch/reset/overwrite them to obtain a different baseline. The Owner/Architect controls later publication.

## 3. Baseline, independence and historical crosswalk

### 3.1 Reconstruct the actual application first

Record actual workspace version/commit if exposed, source fingerprint or inventory if not, date, environment, visible routes, actual first-party file coverage, and available/absent tools. Separate published baseline from locally visible content, existing uncommitted changes and historical claims. Missing .git, package-lock.json, npm lint script or native runtime in Studio must not be mistaken for a repository defect without evidence. Do not install or generate them.

Inspect current source before forming conclusions from earlier product research, and record initial observations before historical comparison. Prior familiarity is not independence; disclose known exposure. Do not pretend earlier recommendations were unseen if they were already provided in context.

Starting references after initial mapping:
- README.md; AGENTS.md; docs/handoffs/CURRENT-STATE.md; docs/decisions/ENGINEERING-DECISION-WORKFLOW.md.
- docs/evolution/CANONICAL-V2-CONTRACT.md and applicable current architecture/engineering contracts; docs/engineering/AUTOMATED-QUALIFICATION-PROTOCOL.md.
- docs/product-design/ux-rethink-2026-12-04/unified/ and its owner requirements, integrated design and qualification.
- docs/product-design/tf-ai-01/OWNER-REQUIREMENTS.md, DELIVERY-REGISTER.md, GOOGLE-AI-STUDIO-ROADMAP.md, P0-PARTIAL-HANDOFF-2026-12-08.md, PROVIDER-INTEGRATION-CONTRACT.md, G01–G05 specifications, G02-PERSISTENCE-CONTRACT-DESIGN.md, G04-STAGING-STORAGE-CONTRACT.md, and FINAL-INTEGRATED-DELIVERY-REPORT.md if it actually exists in this workspace.
- docs/evaluation/ and prior work-package qualification, gate and risk reports.
- Earlier TermForge research: docs/product-research/01-independent-discovery/ (README, RESEARCH-ASSIGNMENT and reports 01–07).

The preceding TermForge research (TF-RESEARCH-01) is a real historical methodological precedent. PCC's independent/comparative product and UI research is a methodological reference, not a source of TermForge requirements. The companion ARCHITECT-RESEARCH-DESIGN.md provides pinned reference links and design rationale; no need to access the separate repository from Studio.

### 3.2 Reassess prior findings instead of recycling them

After independent discovery, crosswalk every material earlier finding/recommendation and current owner requirement where applicable to the actual source. Classify resolved, partially resolved, still open, regressed, superseded, intentionally restricted, no longer applicable, or not verifiable. Include the known P0 live Discover timeout problem and final G05 closure subjects (exact promotion approval, backup proof, audit/receipt recovery, field coverage, provenance) as questions to re-evaluate, not predetermined conclusions. Do not assume a reported correction exists in the current source; do not reopen a genuinely resolved issue without new evidence.

Account for older IDs (TF-RESEARCH-01 F/REC/IDEA/REJ), owner-usability requirements, TF-AI-01 AI-01–20 and ST-01–07, and significant P0/G01–G05 correction findings available in the workspace. Preserve traceability to original intent, note contradictions, map to current components, and cite actual evidence. If historical reports are absent, record the limitation rather than inventing the missing contents.

## 4. Research protocol — six substantive refinement cycles

Use relevant actually available Superpowers methods: brainstorming for alternative designs, systematic debugging/root-cause tracing for problems, critical/builder review for proposals, planning to make future recommendations testable, and verification-before-completion for the research boundary. No implementation/TDD edits. A separate reviewer or specialist subagent may be used only if the environment truly supports read-only agents and their outputs remain inside authorized Markdown; otherwise conduct independent perspective passes yourself and disclose. Never simulate tool/skill/agent execution or invent external evidence.

Follow the six-cycle research progression in the prior TF-RESEARCH-01/PCC assignments, incorporating the engineering decision workflow:

1. **Discover and frame / intent and scope.** Map current goals, actual capabilities, user jobs, routes, architecture, constraints and assumptions; establish coverage inventory, baseline evidence and synthetic scenario matrix.
2. **Investigate / architecture and semantics.** Trace actual source, state transitions and control/data flow through UI, controllers, application, domain, provider transport and persistence. Investigate suspected failures, reproduce only where safe, identify alternative causes, distinguish exact evidence from assumptions.
3. **Diverge / evidence and reuse.** Explore genuinely different workflows, UX architectures, better algorithms and new capabilities. Examine existing reusable components and previous research AFTER independent observations. Include no-change, simplify, merge, remove, replace, reuse, build and defer alternatives. Preserve original ideas.
4. **Challenge / failure and integrity.** Stress the existing design and your own proposals with counterexamples: scientific ambiguity, Turkish language, data loss, stale state, cross-tab/cross-store failures, consent/cost/privacy, partial results, huge workloads, accessibility, maintenance and migration. Reject weak ideas and record why. Do not confuse elegance or novelty with user value.
5. **Refine / efficiency and delivery.** Turn the strongest findings and ideas into concrete alternative user journeys, conceptual designs, architecture options, relative effort/risk, dependency/validation needs and independently testable future slices. Compare targeted repair versus deeper structural change; identify what can be safely deferred. Do not implement.
6. **Synthesize / challenge and reconcile.** Reconcile contradictions, duplicate findings and competing recommendations. Deliver prioritized coherent strategies and an Owner decision agenda, not an implementation authorization. Check coverage, evidence, links, factual uncertainty, completeness and file change boundary. Record actual before/after changes to key hypotheses and recommendations across the cycles, not six ceremonial headings.

Write findings progressively to their respective report files. If context limits or an interruption prevent completion, record exact last inspected areas, remaining work, current IDs and continuation instructions in the report set. Do not present a preliminary survey as a full audit.

## 5. Full-product and full-codebase scope

Build an inventory of all available first-party modules, routes, source files, styles, tests, scripts, configurations and architectural docs. Inspect substantial first-party files and cross-cutting call paths comprehensively; do not equate filename enumeration or a prior report with reading implementation. Group dependencies, generated output, lock internals, assets and third-party code rather than pretending they were reviewed line-by-line. For each inspected module/file record what was checked, relevant symbols, findings or no issue in reviewed scope; enumerate uninspected material and why. Never claim 100% coverage without an auditable denominator and actual inspection.

Cover **all actual routes and workspaces** (verify names against the latest source):
- Home, shell, global search/navigation, EN/TR locale, settings, onboarding and status.
- Discover: text/source intake, extraction, candidates, local/semantic matching, manual curation, group/family context, retention, shared AI review and exact field decisions.
- Lexicon: concepts/expressions, preferred/alternative/abbreviation forms, definitions, subject fields, evidence, provenance, assertions, lifecycle, search, filtering, duplicate/homonym review, Decision Memory, Saved Lexicon AI review.
- Terminology Review/enrichment and shared AI Review Inbox, selection across pages, queue/coverage/human/application state, opt-in next-day continuation, export/clear and recovery.
- Manuscript & Translation Review / Writing QA: scientific editorial rules, terminology consistency, EN/TR paired segments, context and exact spans, advisory AI, reviewer fatigue and practical editing/reuse.
- Phrasebank and academic language: collocations, rhetorical purposes, context, retrieval, editorial profiles, continuity, export and integration with writing.
- Turkish Word Analysis: morphology, mixed language, casing, scientific symbols and relevance.
- Data Management: controlled import/export, staged collections, mapping, local reconciliation, five-layer inspector, G05 staging AI and selective promotion, backups, recovery and canonical versus working data.
- Settings and AI Connections: official local ChatGPT plan pathway, separate API credentials, Gemini Studio managed caller, other configured providers and offline/manual paths, model/account state, local embedding model installation/qualification, index membership and search behavior.

Do not treat this list as exhaustive if the actual product includes additional routes or mechanisms. Inspect feature interactions, not only individual screens. Compare the current product map with historical maps; identify newly added, removed, restricted, partly working, redundant or misleading features.

### 5.1 Academic workflows and UX

Evaluate end-to-end tasks from first use and repeated expert use. Include:
- novice thesis writer extracting terms from a short scientific passage and building a bilingual lexicon;
- experienced biomedical/dental editor reconciling 2,310 candidates, reviewing a chosen 100–200, returning later without unnecessary repeated work;
- translator dealing with an incomplete 600-concept EN/TR lexicon, competing meanings, partial field acceptance, next-day continuation;
- curator reconciling 2,000 staged rows across individually permitted synthetic files, comparing original/working/canonical/AI/final layers, retaining unresolved records and approving only selected changes;
- manuscript review, paired EN/TR QA, academic phrase retrieval, Turkish-inflected technical text;
- switching documents/workspaces, interrupted or failed AI request, navigation, backup, restore, reload, cross-tab conflict and offline operation.

Use plausible synthetic passages and values; e.g. clinical attachment loss vs clinical attachment level (CAL), Klinik ataşman kaybı vs proposed Klinik bağlantı kaybı, p53/P53, Co/CO, CD4+/CD4++, TNF-α and Turkish İ/I/ı/i. These are test scenarios, not independently established scientific judgments. Include other disciplines and counterexamples. Where safe UI access exists inspect actual visible layout and meaningful interactions rather than just source component structure. Otherwise give conceptual journey analysis, not fabricated click results.

Evaluate information architecture, discoverability, labels, translation/localization consistency, clutter, visual hierarchy, repeated controls, unnecessary clicks, keyboard/focus/touch/accessibility, desktop and responsive layouts (1440/1280/390 representative widths if available), dense tables, selection, filtering, progressive disclosure, empty/loading/error/partial/unknown/stale states, dirty navigation and feedback. Distinguish observed UI from conceptual alternatives. Explore what can be combined or contextually surfaced without collapsing different scientific authorities. Preserve safety confirmations while reducing unnecessary friction; avoid requiring researchers to understand internal database/transport terminology.

For major design proposals provide concrete before/after sequences, proposed page organization and states, text wireframes or Markdown diagrams, alternatives, lost affordances, accessibility consequences and validation criteria. Compare retaining and improving current architecture, a converged task-oriented experience and at least one credible more substantial alternative. No obligation to recommend a redesign.

### 5.2 Engineering, architecture, reliability and data integrity

Investigate actual dependency direction, module boundaries, state ownership, event flow, duplication among review entry points, large components, complexity, cohesion, testability, errors, asynchronous freshness, cancellation, concurrency, exact consent, batch transactions, backpressure, rendering and performance. Identify measured or traceable bottlenecks; distinguish complexity estimates from benchmarks. Evaluate whether a long component needs decomposition based on responsibilities, not line-count rules. Compare reuse, targeted fixes, incremental refactoring and deeper alternatives with migration and regression cost.

Trace critical paths: user selection -> exact plan -> consent -> provider/transport -> strict terminal response -> grounding -> per-field coverage -> human decision -> exact approval -> canonical gateway -> actual audit -> receipts/recovery. Test competing/obsolete identities in the reasoning: source/document/run, target/row/collection ID, generation, revision, content digest, model/provider/account/credential epoch, request attempts and approval. Distinguish proposed, staged, approved, partial and committed states. Review interrupted, ambiguous provider execution, timeout, cancellation, reload and replay, not just happy paths. No unsafe live calls.

Review local-first/browser-origin and local-server boundaries; canonical v2 versus staged collections versus opt-in Inbox versus phrase workspaces; exact source/provenance and evidence; backup proof; CAS/revision/generation; 250 actual operations per atomic batch and dependency grouping; crash between stores, idempotency and replay; trusted intake versus integrity digest; strict schema, allowlists, privacy, quota/retention/deletion/restore/corruption and cross-tab behavior. Check whether latest code still satisfies approved storage and provider contracts. Explicitly analyze unselected fields, exact protected text, partial approvals, stale targets, receipt authenticity and no hidden canonical/global-search/index admission.

Review all relevant tests and test-oracle quality. Separate unit mocks, source assertions, real browser/IndexedDB behavior, native logs, environment-specific behavior and user/live acceptance. Check tests that can pass while the intended workflow fails. Propose precise future reproductions, regression tests and acceptance conditions INSIDE Markdown. Do not run tests requiring unsafe state or source modifications.

Analyze scaling at representative candidate/library/staging sizes, cold vs warm behavior, query/index computation, repeated projection, queue packet bytes/groups, cancellation, memory/durable quotas, responsiveness and real-time versus deferred computation. Give safe actual measurements only when available, otherwise specify how to measure. Do not claim a new performance speedup from an untested proposal.

### 5.3 Scientific language, NLP, academic quality and AI value

Critically evaluate terminology science: concept vs expression, synonymy, translation equivalence, abbreviations, homonymy, domain, morphology, preference, evidence, provenance, assertion and uncertainty. Examine exact Unicode/UTF-16 source fidelity, Turkish grammar and inflections, mixed scientific text, compounds, symbols, cross-language false positives and false negatives, candidate ranking and review burden. Challenge whether data fields and algorithms correspond to actual editorial tasks. Identify scientific confidence gaps and unsafe implicit claims.

Evaluate academic writing and translation QA, rhetorical phrasebank, editorial consistency, reading-to-lexicon-to-writing knowledge reuse and researchers' long-term knowledge maintenance. Distinguish scientific evidence from AI output, user preferences and synthetic examples. Propose meaningful stratified holdout evaluation, expert review, precision/recall, coverage, workload/time and error-severity measurements with rights/privacy prerequisites. No invented corpus statistics or claim of real-data/scientific qualification.

Evaluate deterministic algorithms, local NLP, lexical/semantic retrieval, EmbeddingGemma and index compatibility, AI review prompts/packet contracts, output schema/grounding, source attribution, missing fields, incomplete coverage, repeated work, provider readiness, reasoning/configuration, latency, quota/cost classes, security and optional local/offline capability. Distinguish documented/intended, source-wired, synthetic-tested and genuine live provider behavior. Assess why a general chatbot is insufficient and where deterministic tools are more trustworthy; propose AI only for demonstrable value. Do not invent provider APIs or promise subscription access across environments. Explore future interoperability and scholarly evidence integrations as proposals, with licensing, privacy, validation, dependency and migration requirements. No external service use in this task.

## 6. Required evaluation of the Owner-supplied Studio suggestions

Treat these as **research inputs, not execution commands**. Do not click or accept any generated Studio suggestion. The Owner supplied these exact proposals:

**SUG-01:** "Build the base `src/features/exchange/StagingCollectionsWorkspace.tsx` component that allows users to create, name, and manage independent terminology collections using the existing shared design system, ensuring strict runtime validation of persisted fields."

**SUG-02:** "Create the `src/adapters/storage/staging-collections-store.ts` file implementing a Dexie IndexedDB database named `termforge-staging-v1` with the required schema, including RAM-only by default and explicit opt-in persistence logic as defined in the staging design contract."

The Architect verified both paths exist in published G05 source; that does not prove correctness in your current workspace. Reopen actual files, call sites, tests and G04 storage contract. For each suggestion record EXISTING / PARTIAL / MISSING / DUPLICATE / OBSOLETE / IMPROVEMENT / NOT VERIFIED (as appropriate), evidence, actual missing capability if any, risk of recreating the implementation, and recommended action (preserve, improve, defer, reject, or future feature). Specifically assess management UX, design consistency, responsibility split, strict persisted validation at the adapter boundary, actual RAM-only/default behavior, opt-in, concurrency, recovery, and promotion interaction. Do not conclude a base component or store must be created just because Studio generated a suggestion. Explore genuinely better designs rather than rewriting existing functionality.

In future-opportunity research, consider whether a context-aware existing-capability inventory or better suggestion discovery could avoid such redundant suggestions, if it is useful. Do not confuse Studio's external suggestion UI with a TermForge feature defect.

## 7. Evidence standard and finding format

Use stable IDs unique to this research: `TF2-F-###` (defect/finding), `TF2-I-###` (improvement), `TF2-N-###` (new opportunity), `TF2-R-###` (rejected/deferred option), `TF2-D-###` (Owner decision), `TF2-J-###` (journey). Link across documents instead of duplicating conclusions. Never reuse old IDs as if new findings.

Evidence labels:
- **REPRODUCED-SYNTHETIC**: actual observed safe isolated reproduction with steps and evidence.
- **CONFIRMED-SOURCE**: direct source trace proving the stated narrow fact or invariant violation; not a live observation.
- **OBSERVED-PREVIEW**: actual UI observation without proven root cause.
- **HISTORICAL-REPORT**: earlier docs/CI/agent report only; give version/date.
- **STATIC-RISK / HYPOTHESIS**: plausible failure or cause with missing verification.
- **COVERAGE-GAP / NOT-RUN**: missing relevant evidence or unavailable environment.
- **INTENTIONAL-RESTRICTION**: current policy or approved scope, not automatically a bug.
- **CONCEPTUAL-PROPOSAL**: unimplemented design or idea.

For each material finding provide:
- ID, title, category, affected user job and expected/actual behavior.
- Severity (critical/high/medium/low, with data-loss/security/science/workflow impact rationale), evidence label and confidence independent of severity.
- Exact current source path, symbol and line range if reliable; relevant call chain/contract/test; current baseline and evidence limitations. Cite actual relative links or pinned references; do not invent lines.
- Minimal safe reproduction or static trace, triggering conditions and realistic counterexample.
- Root cause if established, competing explanations if not, and what evidence would discriminate them. A future remedy for an unconfirmed cause must be labelled conditional.
- Proposed targeted remedy, structural alternative and no-change option where appropriate; consequences for users/data/science, dependencies and failure modes.
- Future acceptance test demonstrating the user-visible outcome and important invariant, with relative effort/risk; no code changes.

For each substantial improvement or feature idea provide the problem/opportunity, existing overlap, concrete example, proposed experience, alternatives, preserved/lost affordances, feasibility, expected benefit, complexity, privacy/rights/scientific/cost/migration implications, validation criteria and recommended disposition. Distinguish measured benefits from hypotheses. Do not assign invented percentages, benchmark figures, schedules or false precision. Small ideas can be grouped if traceability survives. No minimum number of findings, no artificial length cap and no padding.

## 8. Independent ideation and strategic options

Generate original ideas from academic jobs-to-be-done, not a list of current buttons. The following are research prompts, not mandatory features or Owner preferences:
- Could the reading, term discovery, bilingual curation, manuscript review and phrase retrieval workflow become more coherent without losing the independence of authoritative and unapproved data?
- Could task-centric, document-centric, collection-centric, contextual inspector, keyboard/power-user or beginner/expert approaches reduce switching and repetitive work?
- Which tasks currently require knowledge of engineering internals? Which states or controls could be clarified, consolidated, made progressive, or removed?
- What capabilities for scientific evidence, terminology maintenance, scholarly language reuse, translation and learning would materially differentiate this product from a general chatbot or generic termbase?
- Could local-first, hybrid optional AI, caching, incremental review, smarter field-level coverage and deterministic analysis reduce review burden and cost?
- What interoperability, long-term knowledge continuity, domain adaptation, accessibility or collaboration opportunities are worth exploring, and which would undermine privacy or simplicity?
- Which major existing capabilities should remain separate because combining them would damage trust, scientific meaning, user control or data integrity?

Propose genuinely distinct coherent product directions: (A) stabilize and optimize existing workspaces; (B) selective convergence and workflow simplification; (C) a more substantial product evolution if justified. Compare alternatives including current design on actual user value, complexity, feasibility, migration and reversibility, scientific validity, privacy, cost and maintenance. Do not recommend everything; identify strengths to preserve, explicit rejected ideas and trade-offs. For removals/mergers, specify preservation of existing data, migration/recovery, accessible alternatives and lost functionality. Future file-format, cloud, schema, data-admission or provider changes remain proposals requiring separate authorization.

## 9. Prioritization and actionable roadmap (proposal only)

Produce one deduplicated recommendation catalogue linked to findings, opportunities and earlier requirements. Separate:
- safety-critical corrections and verified blockers;
- high-value workflow improvements and simplification;
- medium-term engineering/scientific quality investments;
- exploratory innovations;
- preserve/no action/reject/defer.

Qualitatively rank impact, severity, confidence, effort, risk, dependencies and reversibility; do not disguise subjective weighting as measured data. Identify what evidence would change priorities. Distinguish work possible without new data/provider access from work requiring Owner decision, rights/privacy approval, scientific qualification or migration. Group into coherent future vertical slices with user outcome, dependencies, exit/acceptance criteria and rollback/regression boundaries. Provide at least two meaningful strategy sequences and a recommended sequence; no arbitrary calendar promises. No execution starts during this assignment. The roadmap is for later Owner/Architect discussion, not authorization.

## 10. Required deliverables — nine new Markdown reports

All primary output belongs under `docs/product-research/02-post-tf-ai-01-deep-review/`. Use English engineering documentation, preserving exact EN/TR scientific/UI examples. Use relative cross-links and stable IDs. Detailed reports carry all analysis; chat response must be minimal.

| Report | Required substance |
|---|---|
| `README.md` | Executive synthesis, actual baseline/status, strongest findings, strengths, most valuable improvements and original ideas, top risks/decisions, linked index and limitations. Write last. |
| `01-current-product-codebase-and-coverage.md` | Actual inventory, capability and architecture map, audience/jobs, route/workspace status, complete file/module inspection ledger, evidence/environment boundaries, old-vs-current mapping. |
| `02-defects-root-causes-and-remediation.md` | Full defect/finding register with precise source traces, severity/confidence, reproductions or hypotheses, repair options and future regression tests; separate intentional restrictions. |
| `03-ux-ui-and-user-journeys.md` | Journey-level friction, current actual layouts, accessibility/localization/responsive evidence, alternative information architectures, before/after flows, conceptual wireframes, specific design improvements. |
| `04-architecture-performance-security-and-data-integrity.md` | Cross-cutting engineering review, storage and provider boundaries, approval/receipt/recovery, scalability, maintainability, test-oracle gaps, structural alternatives and measurable validation plan; cross-link defects. |
| `05-scientific-language-nlp-and-ai-quality.md` | Scientific terminology/EN-TR/morphology/QA/phrasebank critique, AI and local retrieval quality, evidence limitations, scientific evaluation and future capability proposals. |
| `06-existing-capability-improvements-and-consolidation.md` | Prioritized existing-feature improvements, preserve/simplify/merge/remove/replace comparisons, concrete designs, SUG-01 and SUG-02 dispositions, value/risks/acceptance. |
| `07-new-product-opportunities-and-alternatives.md` | Original concepts and feature portfolio with realistic academic scenarios, distinct strategies, competing ideas, explicit rejected/deferred options and feasibility/dependencies. |
| `08-prioritized-roadmap-traceability-and-six-cycle-review.md` | Master recommendation register, item-level historical/Owner crosswalk, dependencies and alternative phased roadmaps, decision agenda, actual six-cycle changes of mind, limitations, independent/self-review and final change-boundary verification. |

Additional Markdown annexes inside this directory are allowed if they improve navigability of a very large inventory or evidence register. Do not create duplicates solely to enlarge the package. Preserve all existing docs, including the two new dispatch/preparation documents. Make the nine primary reports substantive and mutually consistent; no placeholder files.

## 11. Final quality gate and response

Before completion:
- Verify that each major current workspace, user journey, first-party module class, current constraint, known residual concern and both supplied suggestions has an explicit researched disposition or documented reason for omission.
- Verify all material factual claims against actual inspected source/evidence; distinguish observed behavior from inference and hypothetical future designs.
- Verify defect/improvement/new-feature separation, independent ideas, alternatives, rejected weak proposals, actual root-cause work, specific future acceptance criteria, trade-offs and coherent prioritization.
- Verify historical item/Owner requirement traceability, evidence labels and six substantive refinement cycles.
- Read the reports as a skeptical future reviewer; check links, IDs, contradictions, missing evidence and unjustified conclusions.
- Compare initial/final file inventory and available digests/status; confirm the only authorized changes are new Markdown research reports in this directory. Do not claim a stronger boundary proof than the tooling supports.
- State actual completion or PARTIAL, uninspected areas and continuation state. Do not call a source-only survey a live validation.
- Stop. No code, implementation prompt, auto-fix, additional development block, deployment, automatic sync/push, or new provider call.

**Chat response:** one short Turkish sentence only after the reports are written and checked, for example: "Analiz tamamlandı; araştırma raporları docs/product-research/02-post-tf-ai-01-deep-review/ altında kaydedildi." If incomplete, say "Analiz kısmen tamamlandı; kalan kapsam ve devam talimatları raporlarda." Do not paste the report or a long summary in chat.
