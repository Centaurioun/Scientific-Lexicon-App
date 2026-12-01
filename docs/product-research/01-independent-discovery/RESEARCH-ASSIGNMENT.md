# TermForge — Independent Product Discovery, Full-Codebase Review and Evolution Research

**Assignment ID:** TF-RESEARCH-01
**Date:** 2026-12-01
**Status:** Authorized documentation-only independent research. No implementation or release authorization.
**Starting engineering baseline:** application source `1a141d81873609b9a31be4c7504bfb8df7577177`; final native run 46583341481, 265/265 PASS; documentation closeout `0c38d283ce7bb7d4372728971db41619e885d9b8`. Verify the actual imported workspace version rather than assuming these identifiers describe it.
**Method precedent:** PCC-RESEARCH-01, Proactive-Co-Creator, pinned commit 743cdbdba20e2e4ae56dc61c7419dc06760e5d02, docs/product-research/01-independent-discovery/RESEARCH-ASSIGNMENT.md. This assignment adapts the research method, not PCC product requirements. No need to retrieve PCC or its recommendations.

## 1. Mission

Act as an independent multidisciplinary research team combining scientific terminology and lexicography, bilingual English–Turkish academic language, scholarly writing/editing, dentistry and biomedical research as initial example domains, computational linguistics and NLP evaluation, product strategy, UX/accessibility, software architecture, data integrity and privacy.

Study the entire actual TermForge application from first principles. Discover how it could become substantially more valuable for researchers, thesis authors, academic editors, translators, terminologists and other scholarly users. Investigate existing behavior and code, identify defects and inefficiencies, uncover unmet needs, challenge design assumptions, and invent better possibilities. Consider what should be preserved, improved, simplified, merged, replaced, removed, or added. The owner wants genuine independent insight, including ideas they and previous reviewers have not considered.

The goal is not another predetermined hardening cycle, endorsement of the current design, a generic list of features, or an obligation to find bugs. Green tests are evidence of specific engineering behaviors, not proof of product utility, scientific validity, absence of bugs or production readiness. Equally, do not invent faults or propose changes just to fill a report. Identify strengths worth protecting and opportunities not evident from a conventional code audit.

The sole deliverable is a comprehensive written research package. No application implementation.

## 2. Product context and desired outcomes

TermForge originated as a local-first scientific and academic language intelligence platform. The intended workflow is discovery of terms from scientific source text, inspection of exact context and ambiguity, human review, maintenance of concept-based bilingual terminology, and reuse in scientific writing and editing. Its seven feature packages now also provide staged data operations, bounded source enrichment and external-review packet exchange, an academic phrasebank and editorial profiles, writing and paired EN/TR translation QA, and experimental Turkish/mixed analysis.

Investigate the real needs behind these capabilities rather than assuming the existing feature structure is the best product structure:

- Extract and discover useful scientific terminology, including unfamiliar single- and multiword terms, abbreviations, names and scientific symbols, without losing source context or mistaking surface similarity for equivalence.
- Build, curate, retrieve and reuse a trustworthy personal bilingual scientific lexicon. Distinguish concepts, expressions, language, preference, evidence, provenance and verification; cope with duplicates, homonyms and partial translations.
- Work with academic phrases, collocations, rhetorical functions and editorial conventions in a way that supports actual scholarly writing, not just collecting lists.
- Review academic manuscripts and translations for meaningful inconsistency or terminology issues; help editors prioritize findings, understand context, and act deliberately. Distinguish style preferences from scientific assertions and translation validity.
- Support English, Turkish and mixed technical text realistically, including morphological complexity, exact identifiers, and the needs of both novice and experienced users.
- Organize, preserve, recover and transfer valuable research work over time. Make ordinary tasks straightforward without requiring users to understand engineering internals.

These are outcome statements, not fixed UX, architecture or feature mandates. Identify additional jobs-to-be-done. Consider novice thesis author, experienced biomedical researcher, academic editor/translator, and long-term termbase curator. Do not hardcode medicine/dentistry as the entire market.

## 3. Independence and evidence

Form your own observations and proposals before reading any later comparative research, owner brainstorming, external product proposal lists, or other reviewers' conclusions for this assignment. Existing repository documentation, prior work-package reports and accepted research are legitimate context; distinguish inherited intent and historical evidence from current source behavior and original ideas. If prior proposals are already in your context, disclose exposure instead of claiming perfect independence. Do not seek unpublished branches or launch the second-stage comparison.

Begin with actual workspace inventory and actual code, then use relevant documents to reconcile intent and evidence. Starting references include:
- README, AGENTS, docs/handoffs/CURRENT-STATE.md
- docs/architecture/MASTER-DESIGN-BASELINE-v1.0.md and docs/specifications/S1-IMPLEMENTATION-CONTRACTS-v0.1.md
- WP01–WP07 plans/acceptance reports; docs/evaluation/FINAL-INTEGRATED-REVIEW-REPORT.md, FINAL-INTEGRATED-REVIEW-REGISTER.md, FINAL-NATIVE-ENGINEERING-QUALIFICATION.md
- docs/evaluation/G4-REAL-DATA-READINESS.md and G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md
- Current source, tests, configuration, existing research links and actual preview.

Do not merely restate the final review or residual register. Check whether previous conclusions still hold, identify new issues and product opportunities, and say when a known limitation is intentional rather than a defect. Do not repeat completed research without a new question. Existing research may inform ideas, but do not claim external products, packages, licenses, APIs, datasets or model capabilities are currently qualified unless actually verified. External comparative research, benchmarks of other products and package acquisition belong to a later owner-authorized assignment. No new external research/network calls for this phase.

Record date, actual commit/version when available, workspace and preview environment, inspected materials, and limitations. If commit ID or tooling is unavailable, say so. Source inspection, historical documentation, observed preview, and reproduced behavior are different evidence types. Do not invent code paths, line numbers, measurements, test outcomes, tools, subagents, skill execution or citations.

## 4. Hard authorization boundary — research and new Markdown only

You may inspect the entire current workspace, application source, architecture, existing tests, configuration, documentation, and existing preview. You may run available existing non-mutating checks only if they do not alter tracked files, install anything, change data or require a new environment; if build/dev tooling auto-generates tracked files, avoid it. Use existing preview and safe isolated synthetic sessions where available. Do not use the owner's real browser profile, personal data, saved library, connected apps, credentials, .env contents, tokens or unpublished manuscripts. If isolated state is unavailable, restrict investigation to read-only source and safe UI observations; mark unverified. No live provider, AI/API, external source, corpus, telemetry or network transfer of text. Existing disabled connectors stay disabled. Do not exercise production or user state.

You may create **new Markdown research files only** beneath:

`docs/product-research/01-independent-discovery/`

Preserve this RESEARCH-ASSIGNMENT.md unchanged. All existing product source, styles, tests, configs, schemas, package.json, package-lock.json, CI, generated tracked files including next-env.d.ts, AGENTS.md, README and existing documentation must remain unchanged. No code fixes, refactors, dependency installation/upgrades, migration, new test files, prototypes, temporary scripts, executable artifacts, screenshots committed to repo, automated fix actions, deployment, publishing, or automatic push/merge. Illustrative code, Mermaid diagrams, pseudocode, proposed DTOs and text wireframes may appear INSIDE new Markdown only, clearly marked conceptual. Do not change anything to unblock research. No real user data. If a tool creates transient untracked output by necessity, do not include it in deliverables; prefer no output outside the authorized directory. Never delete pre-existing user files. Owner performs manual GitHub sync after completion.

At start and end use available change inspection and tracked-file hashes/diffs to verify only new research Markdown files exist. If git or hash tools unavailable, record precisely what could be checked; never claim byte identity without evidence. If an accidental change occurs, report it and restore only the known accidental change when safely possible; do not reset unrelated work. Continue useful inspection when an individual tool is blocked; do not ask for routine product approvals.

Current G4 NOT READY, G5 NOT ESTABLISHED, G6 NOT APPROVED, DOCX excluded. These are hard execution boundaries, not intellectual prohibitions on proposing future alternatives. You may challenge the long-term architecture, propose real-world data workflows, source integration, models, schema changes, persistence, localization, file formats or simplification only as future research options, explicitly naming their dependencies, migration risks, rights, evidence and authorization gates. Do not implement them or treat the research assignment as approval.

## 5. Research method — Six-Cycle Iterative Refinement

Use relevant actually available Superpowers skills (brainstorming, systematic debugging, critical review, planning, verification-before-completion) and equivalent methods if not available. Do not invoke implementation workflows. Actual team/subagent review only if supported and useful; otherwise perform distinct perspective passes yourself and disclose. Avoid redundant fan-out. Every cycle must substantively refine findings, not create ceremonial headings.

1. **Discover and frame:** Reconstruct product purpose, audiences, jobs, workflow map, current strengths/weaknesses and assumptions. Inventory all major tracked first-party code, tests and configs by module. Define representative synthetic cases.
2. **Investigate and gather evidence:** Systematically inspect source and trace data/control flow, explore safe representative journeys and record evidence. Reproduce meaningful defects if possible; distinguish confirmed causes, static risks, coverage gaps and intentional limitations. Analyze actual usefulness, not just test success.
3. **Diverge and invent:** Generate alternative product experiences and technical approaches, including improving, combining, removing, replacing or adding capabilities. Think beyond current routes, data model, algorithms and prior roadmap. Start from unmet user needs. No arbitrary idea-count quota.
4. **Challenge and compare:** Critically challenge current design and your own proposals. Compare alternatives and retention of status quo; consider scientific validity, cognitive load, user effort, performance, maintainability, cost, privacy, data durability, rights and regression risk. Explicitly reject weak ideas and explain why. Avoid novelty for novelty's sake.
5. **Refine and make actionable:** Develop strongest proposals with concrete academic scenarios, before/after workflows, conceptual designs, technical implications, dependencies, risks, validation/acceptance criteria and estimated relative effort. Separate cheap improvements from material product/architecture changes.
6. **Synthesize and review:** Reconcile proposals into coherent strategic options, priorities and candidate sequencing. Record disagreements, uncertainty, rejected alternatives and owner decisions. Verify coverage, evidence, contradictions, no code changes and actual completion. Document how significant ideas changed across cycles.

## 6. Full-codebase inspection and engineering research

Inspect the actual first-party tracked source comprehensively, not only recent diffs, large files or known hotspots. Build a file/module coverage inventory from available workspace listing; include src application/domain/adapters/features/components/routes/styles, tests, scripts, package/dependency contracts, runtime configuration and CI. Group generated files, build output, lock internals and third-party modules separately; inventory them but do not attempt to read node_modules line-by-line. For substantial first-party modules record files, responsibility, what was checked, findings or no issue found in reviewed scope. For omitted files/areas give reason. No false 100% coverage if tools/context prevent reading. Distinguish actual code read from filename listing or prior report. Consider cross-cutting invariants across every route and module, not isolated local tests.

Investigate code structure, modular boundaries, duplication, coupling, ownership of state, type/validation contracts, algorithm complexity and work limits, UI rendering, caching, concurrency/cancellation/lifecycle, error handling, stale state, transactions/approval gates, persistence/recovery, exact spans, Unicode, privacy and export, test quality and blind spots, dependencies/tooling, maintainability and accessibility. Examine whether accepted implementations are overengineered or underengineered relative to user value. Prefer evidence over line count or subjective cleanliness. Identify repeated patterns that could be simplified, as well as places where separate implementations are semantically necessary. Do not recommend indiscriminate abstraction.

Review performance with existing actual code, current bounded rendering and available safe observations. Examine cold/warm behavior, diverse-group pagination, source window limits, large lexicon/options, cancellation and max-scale QA/TR, avoiding universal speed claims from prior synthetic numbers. Review existing async save/profile paths, approval invariants, phrasebank capacity, canonical/portable recovery and export disclosures without assuming any static risk is a reproduced bug. Challenge test intent and oracle construction; identify tests that pass without verifying useful behavior. Propose future verification methods, including real workflow checks and independent scientific evaluation, but write no test code outside Markdown.

For every material finding: stable ID, affected job and impact, severity, evidence status, current expected vs actual behavior, exact source path/symbol (line if reliably available), safe reproduction or source trace, cause or hypotheses, alternatives, implications, and future verification. Include findings outside the existing FIR register if discovered. Do not recategorize an intentional scope exclusion as a bug simply because an ambitious future capability is desired.

## 7. Product, scientific and linguistic discovery

Explore the actual current application end-to-end: overview; library; extraction; staged data operations, quality inspector, export/recovery; enrichment; phrasebank/editorial; writing QA; Turkish/mixed analysis. For each distinguish working, partial, intentionally restricted, unavailable, misleading or unverified functionality. Trace how a user moves between these workspaces and whether their intended work survives and is reusable.

Use small representative synthetic examples, such as an English biomedical passage with nested terms, acronyms and ambiguous symbols; an EN/TR termbase with incomplete translations and homonyms; paired academic segments containing intentional variants and actual consistency problems; Turkish inflected and mixed technical text; and a long-term curation/backup scenario. Do not use real unpublished manuscripts or external corpus content. Exercise only safe isolated workflows. When inspection is source-only, mark it. Evaluate meaningful outcomes, not only buttons, counts or mock fixtures.

Think like a researcher, editor and terminologist. Explore:
- Candidate relevance, ranking, review burden, exact context, duplicates, concept resolution, definitions and evidence, user feedback, incremental enrichment, and whether the system helps learn and reuse language rather than only collect strings.
- Terminological and linguistic quality: separate concept linking, term extraction, synonym/translation suggestions, language identification, morphology, register, preferred usage and actual validation. Consider real challenges across scientific domains and Turkish/English. A heuristic is not a scientific gold standard; propose measurable expert evaluation and user workload metrics. Avoid asserting G5 from synthetic fixtures.
- Academic phrasebank and writing workflows, literature reading, terminology acquisition and consistency, methods/results/discussion phrasing, editorial rules, bilingual editing and reuse across projects. Consider whether current separate modules or file-based transitions obstruct the user.
- Future roles for deterministic algorithms, local NLP, structured evidence, source databases and optional AI reviewers; distinguish genuine added value from generic chatbot/LLM functionality. Current external source adapters/providers are disabled or simulated; do not claim live capabilities. Propose future evidence/rights/privacy controls for any candidate.
- Long-term library architecture, search/retrieval, organization, terminology maintenance, personal knowledge continuity, format interoperability, import/export, durability and recoverability. Explore viable alternative structures where justified, with migration and backward compatibility risks. Do not assume a feature must be implemented just because it is possible.

For substantial ideas give concrete synthetic scenarios, problem solved, expected experience, novel value, alternatives, potential drawbacks and dependencies. Include independent opportunities that are not simply the requested list above. Be willing to conclude that a feature is redundant or distracts from core academic workflows. Recommend removals or consolidation only with a clear user-value rationale, preservation/migration of valuable data and explicit lost functionality tradeoffs.

## 8. UX, information architecture and interaction design

Review first-time and repeated-use workflows, navigation and discoverability, workspace separation, terminology clarity, context switching, progressive disclosure, review actions, keyboard/accessibility, mobile/desktop, loading/error/empty and stale states, persistence expectations, export/recovery and clarity of advisory/verified states. Investigate where users are forced to understand internal schema, synthetic gates or process details to perform ordinary tasks. Safety boundaries remain real; distinguish improving their explanation from bypassing them.

Compare at least two genuinely different plausible information architectures, including retaining/improving current separate workspaces and a more integrated task-oriented experience where useful. No obligation to recommend a redesign. Consider simplified modes, project-centered or document-centered flow, contextual tools, and power-user workflows as exploratory alternatives, not approved feature list. Use before/after user journeys, Markdown wireframes, conceptual diagrams and examples if useful. Identify both features that should become more accessible and features that should be hidden, combined or removed. Prioritize research productivity and cognitive effort over cosmetic polish.

## 9. Strategic alternatives and recommendation quality

Evaluate multiple coherent long-term directions, including preserving a focused local terminology tool versus deeper integrated academic language workspace, and other genuinely distinct strategies discovered during research. Discuss tradeoffs, opportunity cost, user fit, technical complexity, operational/legal prerequisites, scientific evaluation and maintainability. Distinguish near-term engineering fixes, product usability, simplification/removal, architecture enablers, new capabilities, research hypotheses and release gates. Do not confuse a proposed feature roadmap with authorized execution.

Give significant recommendations stable IDs and map to finding IDs, user problems, affected modules, evidence strength, expected value, urgency, relative effort (small/medium/large, justified), dependencies, risk, scope impact and future validation. For major choices compare at least two alternatives including do nothing/retain where relevant. Distinguish existing known ideas from independently discovered ones. Avoid fictitious precision or scoring every idea with arbitrary numeric weights. Prioritize a small set of strongest recommendations while preserving the wider idea catalogue and rejected ideas. Explain what should NOT be done and why.

## 10. Required research outputs

Create new Markdown files only in the authorized directory. Suggested required file structure (may add new Markdown if substantive, not redundant):
- `README.md`: executive synthesis, most valuable opportunities, what to preserve/avoid, coverage/limitations and linked research index.
- `01-current-product-and-codebase-map.md`: purpose, audiences, jobs, actual feature inventory, source and test file/module coverage matrix, dependency and state-flow overview, evidence boundaries.
- `02-functional-engineering-and-integrity-findings.md`: traceable material findings, root-cause/reproduction status, architecture/code quality, performance, data integrity, privacy, resilience and tests.
- `03-user-journeys-and-ux-research.md`: actual journeys, interaction friction, accessibility, navigation, design alternatives, before/after workflows and conceptual wireframes.
- `04-scientific-language-and-intelligence-research.md`: terminology, NLP/linguistic/QA/AI and scientific evaluation, academic workflows, observed limitations and possible new approaches.
- `05-independent-product-ideas-and-alternatives.md`: original additions, removals, consolidation, replacements, product opportunities, coherent alternatives, rejected ideas and concrete examples.
- `06-prioritized-recommendation-catalogue-and-roadmap.md`: stable IDs, evidence/value/effort/risk/dependency, acceptance criteria, prioritization and strategic sequence; separate decisions/gates, not an authorized implementation plan.
- `07-six-cycle-refinement-and-final-critical-review.md`: substantive cycle changes, critical self-review, conflicts, coverage and explicit uninspected areas, change-boundary verification, actual completion status.

English reports, sufficient depth for later comparative review without repeating investigations. No artificial word/page quota or invented finding target. Cross-reference instead of padding. Label claims consistently: OBSERVED-PREVIEW, CONFIRMED-SOURCE, REPRODUCED-DEFECT, HISTORICAL-REPORT, INFERRED/UNVERIFIED, INTENTIONAL-LIMITATION, EXPLORATORY-PROPOSAL (or equivalent). Separate confirmed defects from possible improvements and scientific questions. Attach evidence within Markdown using reliable paths and concise descriptions, not secrets or source manuscripts. Record actual commands and outputs if executed; do not claim new tests when none run. No automatic external comparative research in this phase.

## 11. Completion and continuity

Write durable findings progressively into the authorized files. If context/tool limits interrupt, preserve partial work and coverage matrix with remaining files/questions; do not claim comprehensive completion merely because a report exists. Before concluding verify:
1. All eight routes, seven work packages, relevant first-party code modules, tests and configuration are covered or explicitly marked not inspected with reasons.
2. Findings distinguish source inspection from runtime observations, hypotheses from confirmed defects, synthetic engineering from scientific validation.
3. Significant independent product ideas include additions, simplifications/removals, alternate designs, practical examples and risks, not only a recycled FIR list or generic requests.
4. Strongest recommendations are actionable for a later owner review, with validation and dependencies; no implementation authority implied.
5. Six-cycle record reflects actual refinement, rejected ideas and unresolved decisions.
6. New Markdown files are readable, cross-linked; assignment and existing tracked files unchanged, change verification limitations explicit.
7. No code, configuration, schema, test, dependency, data, release, external provider or subsequent comparative phase changed or initiated.

Final status: DOCUMENTATION-ONLY RESEARCH COMPLETE, or PARTIAL — EXPLICIT COVERAGE GAPS. Provide a concise Turkish chat summary of actual created paths, major findings, promising original proposals, rejected ideas, coverage/limitations and proof of no application modifications (only if verified). Comprehensive results belong in files. Owner will manually sync, review the independent findings, compare with separate research/brainstorming, decide what to accept/reject and only later authorize implementation. Do not automatically push/merge or begin another assignment.

**Begin independent research now. Stop after the research package is complete or a genuine limitation prevents further safe progress.**
