# Evidence-based design brief for a later Figma phase

**Purpose:** make TermForge easier for a scientific researcher to use while retaining local-first operation, exact evidence, expert controls, and explicit decisions. This is a design brief only. It is not a Figma file, prototype, engineering specification, or approval to implement.

## Product direction to explore

Explore **B+**: task-oriented journeys inside the current four hubs, with a shared **temporary** active-document context where it reduces repeated selection. Keep direct navigation and manual controls for experts. Do not require the user to create a manuscript project or persist source text. Validate with researchers before selecting A/B/C/B+.

## What must stay visible and trusted

- Source excerpt and exact occurrence location beside a recommendation.
- Whether a row is known, new, ambiguous, a possible form, a symbol, a nested phrase, or a rejected/noise candidate, using plain labels and examples.
- Candidate coverage: source/scope analyzed, groups, occurrences, matched concepts, selected for review, deferred/failed if applicable. Keep these counts distinct.
- Execution mode: local heuristic, external model, or embedding; whether it runs locally; what user-selected material leaves the browser; consent and status.
- Decision impact: new concept, new expression, link proposal, keep separate meanings, or reject. Show human terms and languages first; IDs/revisions/digests remain available in expandable details.
- Save scope: Lexicon, Phrasebank, sources, session text, and recoverable backup inclusions/exclusions.

## Minimum coherent screen/state set (18 candidate surfaces consolidated into 10 Figma frames)

The handoff lists 18 potential surfaces: shell; Discover input, manual review, AI review and approval; Lexicon list, detail, enrichment, duplicate review and graph; Studio overview, manuscript QA, translation/alignment and Phrasebank; data management, import and backup; provider settings. Do not create 18 disconnected designs. Use these minimum linked frames/states:

1. **Hub shell / home:** four hubs; user goal language; one primary next action; secondary paths remain discoverable.
2. **Discover setup:** paste/load first; language/domain and document scope in plain terms; manual or assisted choice; limits and S1/S2 under “Advanced”. No Top-N/cap conflation.
3. **Discover results/manual review:** grouped candidates, source evidence, visible group/occurrence counts, review filters and clear “show raw occurrences”; exact symbols/case retained.
4. **AI review mode:** local vs provider clearly named; instruction scope and transmission preview; packet coverage and status; optional packet JSON only under advanced controls; no model-running affordance while disconnected.
5. **Review selection and approval:** conservative list; category/reason; total selected; human summary of changes; reversibility path; technical receipt collapsed.
6. **Lexicon list and concept detail:** preferred label first; EN/TR forms, role, domain/source, review state; add expression vs new concept explained; search mode visible.
7. **Meaning collision / relation review:** same/different meaning first; side-by-side source/definition/domain comparison; “keep separate” safe default; merge is explicit; proposed vs approved graph edge.
8. **Academic Studio overview / manuscript QA:** active source, declared language/scope and temporary status; findings grouped by passage with distinct reasons; explain preference checks vs grammar or scientific review.
9. **Paired EN/TR / alignment:** source/target named; alignment proposals vs accepted pairs distinct; split/merge/review controls only if supported; handoff to paired QA visible.
10. **Phrasebank and data tasks:** Phrasebank persistence and export scope; separate Import, Export, Backup, Restore jobs; supported formats before file choice; backup coverage summary and pre-write preview.

The graph and enrichment deserve secondary panels or progressive disclosure unless research demonstrates frequent primary use. Do not add separate persistent workspace/project management by default.

## Hierarchy, language and help

- Lead each screen with a verb and task outcome (“Find terms”, “Review suggestions”, “Compare two texts”, “Import terminology”).
- Use common English/Turkish explanations for role and state; do not expose WP/PR/G labels in primary controls. Allow language choice consistently.
- Add “Why am I seeing this?” adjacent to prioritization or quality filters; examples should include meaningful multiword terms, nested terms, document labels, scientific abbreviations and Turkish I variants.
- Avoid claims of “scientific quality”, confidence or synonymy unless the term is explicitly qualified. Labels should state evidence type: local rule, dictionary, user-approved, external source, or model suggestion.
- Keep advanced details reachable without crowding first-use decisions. Avoid hiding safety consequences in an info tooltip.

## Visual and accessibility direction

- Keep the restrained green identity and clear primary-action color.
- Use readable body text for evidence and larger state labels; reduce tiny monospace badges to supporting details.
- Keep selected term, source excerpt, reason and action in a stable relationship during scroll. Avoid overlapping sticky panels.
- At narrow widths and enlarged text, stack source/review and detail panes; preserve labels, order, and actions. Make wide tables intentionally scrollable and keyboard reachable.
- Establish a visible keyboard focus system and consistent hit areas. Check contrast, focus visibility, zoom and keyboard task completion during design validation; this audit is not a WCAG assessment.

## Observable researcher-oriented acceptance criteria

1. A first-time researcher can identify where to paste/load a document and run local discovery without first interpreting UTF-16, byte caps or grammar IDs.
2. Before analysis, the researcher can state what language and document sections are included and that the source remains local by default.
3. After analysis, the researcher can distinguish review groups, raw occurrences, known matches and new candidates; controls never imply that a review-count preference changed analyzed coverage.
4. Given a short document containing meaningful long terms, generic group labels, nested terms and distinct scientific symbols, the researcher can inspect why each item appears and keep/reject it without symbol normalization.
5. Before using local or external AI review, the user can identify total candidates, packet coverage and remainder; before external AI, the user also sees provider, exact content scope, data transfer, required setup, and known quota/cost state. Disconnected providers cannot look connected.
6. Before bulk saving, the user can say which concepts and expressions will be created/linked, how many are selected, and where the changes will be saved.
7. Given an abbreviation with two legitimate meanings, the user can choose different meanings and retain both; merge is not the visual default.
8. In Studio, the user can identify the active source and target texts, selected QA mode, and whether a finding is advisory; distinct reasons at one passage remain visible together.
9. Before import, the user can identify supported formats and see new, duplicate, conflicting and skipped rows; no write occurs until the reviewed preview is approved.
10. Before downloading a backup, the user can identify what it includes and excludes across Lexicon, Phrasebank, retained source and temporary document content.
11. At 390px and enlarged text, all primary controls remain visible or are reachable through intentional, labelled scrolling; source and inspector content do not overlap.
12. A keyboard-only researcher can reach navigation, source evidence, selection, review and approval controls in a logical order with visible focus; this needs later direct validation.

## Functional prerequisites that design must not conceal

- Confirmed local UI behavior on one synthetic 433-group run: AI Review reports and generates 120 groups without panel-level remainder accounting. Design must show included/deferred/failed counts; provider packet batching, retry and cancellation remain unverified.
- Establish if Top-N is a ranking/view requirement and what completeness means under existing caps. Do not silently discard partial output.
- Diagnose the owner-reported Gemini HTML/JSON error only with a safe synthetic request and redacted metadata when explicitly available; do not assume model fault.
- Validate source/target transfer and whether accepted alignment pairs feed paired QA.
- Confirm Phrasebank persistence and backup scope in user language; keep session-only as default.
- Decide whether a general EN/TR CSV intake is within product/safety scope. Current allowlist is intentional and remains in force until approved.
- Test large/long candidate ranking with domain experts; no scientific-quality score before validated criteria and evidence.

## Direction comparison

| Direction | Benefits | Risks | Assessment |
|---|---|---|---|
| A — limited simplification in current hubs | Lowest change; quick improvements to labels, hierarchy, responsive layout and import entry point. | Can leave fragmented document and save models intact; may merely polish complexity. | Good near-term fallback; not enough alone for coverage/trust questions. |
| B — task-oriented flows within four hubs | Directly aligns with “find → review → approve”; preserves stable IA and expert escape paths. | Could become a rigid wizard and complicate resuming or advanced work. | Strong candidate; keep steps resumable and non-blocking. |
| C — document-centred workspace | Best potential continuity for discovery and writing QA; context visible. | May become an unnecessary manuscript manager and create pressure to store private text. | Explore only if researcher sessions repeatedly cross workspaces; temporary mode must remain first-class. |
| B+ — task flow plus temporary shared document context | Combines task clarity and continuity without replacing four hubs or requiring durable manuscripts. | State ownership and “temporary vs saved” semantics need careful validation. | Recommended exploration hypothesis; not approved or proven superior. |

## Explicitly out of scope for the design brief

No Figma, prototype, visual mockup, implementation prompt, new provider, automatic term merge, real-data workflow, general import promise, or scientific correctness score.
