# TermForge — Comprehensive Follow-up Product Design Audit

**Dispatch:** TF-PD-AUDIT-02 · **Date:** 2026-12-02
**Disposition:** **FOLLOW-UP AUDIT COMPLETE WITH EVIDENCE**, within bounded synthetic/local scope. This is not software qualification, scientific validation, accessibility certification, or approval for implementation.

## Executive assessment

The first audit’s central conclusion stands: TermForge has a thoughtful, privacy-conscious curation foundation, but the first-use experience still presents a technical extraction workbench where the researcher needs a clear “find useful terms, review, then save” task. This follow-up adds two important bounded findings. First, local heuristic recommendations can overstate relevance on small synthetic inputs: 35 of 36 were selected, including generic illustrative labels and nested fragments marked high priority. Second, a synthetic Discover run produced 433 review groups, while AI Review reported 120 groups and generated 120 recommendations without accounting for the remaining 313 in that panel. This confirms a user-facing coverage gap for that local-review flow; it does **not** establish corpus-wide scientific inaccuracy.

The owner and Architect are right about the product goal, count distinctions, helpful source-aware grouping, AI packet coverage, term meaning, and cross-workspace continuity. They sometimes describe unverified scale or provider failures as though their cause were known. Several needs already have partial safeguards: exact offsets and original symbols are retained; EN case variants can group without merging canonical records; case-insensitive Lexicon lookup exists as a mode; homonym creation is explicit; local heuristic review is named as local/offline; import allowlisting and synthetic-only enrichment are intentional; save/backup scopes are disclosed. The redesign should make these safeguards legible and easier to use, not remove them.

**Recommended design exploration:** B+ as a hypothesis—task-oriented researcher journeys inside the four existing hubs, borrowing a clearly temporary shared document context from C. Keep direct access for experts and session-only privacy. Do not begin with a rigid wizard, manuscript manager, chat interface, or visual rebrand. The most urgent design work is Discover/review trust, understandable labels, and count/coverage semantics, followed by neutral duplicate decisions, cross-workspace document-pair context, and data durability clarity.

## What this pass adds and retains

- The exact updated repository handoff is `de5f66017fc9c5493d352e18f1a409f67b37bdbc`. Its source is the same app source lineage as the first audit; the branch update adds documentation only. Local app evidence was captured from this checked-out branch at a fresh loopback origin on Node v26.12.1 / Next.js 16.4.6, empty local browser state, revision 0. The dev server was restricted to loopback.
- Supported CUA exposed the requested existing Brave tab and its AI Studio app identity. The existing preview had active work. The screenshot request unexpectedly returned a broad accessibility snapshot containing active-source text. I did not navigate, reload, edit, click actions, or save the screenshot or source content to audit files; that content was not used as evidence. I used only structural facts visible without retaining manuscript content: the app shell/workspace controls, local revision indicator, and absence of retained-source records. The displayed preview is served from a hosted AI Studio preview origin; no deployed source SHA was exposed. Its source identity remains **unverified**.
- All fresh content-bearing screenshots show original synthetic text or empty synthetic state. New screenshot IDs F01–F13. Thirteen saved PNGs were reopened and visually inspected. Historical S01–S28 are unchanged copies of the prior approved synthetic screenshots; their original package and independent seal remain untouched.
- Fresh local workflow: first-use Discover; three original synthetic analyses; Local Scientific Prioritizer generation; empty Lexicon, enrichment, Academic Studio, Phrasebank, and Data & Recovery views. Short synthetic results showed 64 groups/66 occurrences and 36 groups/38 occurrences with 35/36 AI-review selections. A 17,247-character synthetic document produced 433 review groups, but AI Review displayed a scope of 120 and generated 120 recommendations. No approval or canonical write was performed in this follow-up.
- No external AI, Gemini, ChatGPT, Claude, embedding, source-enrichment network call, or provider configuration was used. The owner-reported HTML/JSON error was not reproduced and its cause remains unknown.
- The complete first-pass findings, reconciliation, six-cycle notes, design directions, runtime limits, report, screenshot index/manifest, and closeout seal were reread and copied without edits into `prior-audit-snapshot/`; the 28 original screenshot files were copied byte-for-byte into `prior-screenshots/`.

## Prioritized findings

Severity describes product impact at the task decision point, not engineering defect criticality.

### 1. High — Recommendation selection still invites low-value bulk approval

**Evidence:** historical S03/S06/S25 and new F03/F12, plus local result text. On the small synthetic examples, distinct generic strings such as “Group” and “Group B”, a document heading, fragments of meaningful phrases, and meaningful long procedures all entered the candidate/recommendation stream; one run preselected 35 of 36 recommendations. Some are useful terms, some are context labels or nested fragments. Exact precision has not been measured. The UI’s “high-priority scientific terminology” language is stronger than the visible evidence supports.

**Impact:** a researcher may spend time deselecting noise or save labels that are useful only inside that document. A meaningful long method phrase must not be lost by blanket length filters either.

**Design response:** lead with a conservative, user-understandable shortlist and explicit “why this was suggested”; make category and section scope understandable; separate nested alternatives, abbreviations/symbols, methods/statistics, domain terms, and document-specific labels where the product can support that distinction. Keep all candidates inspectable. Make selection defaults explainable and reversible. Do not present frequency, C-value, local heuristics, or an LLM recommendation as scientific correctness.

**Limit:** tiny synthetic demonstrations, no domain-expert labels, no accuracy benchmark. Do not claim “the extractor is inaccurate” from this evidence.

### 2. High — Discover asks about machine capacity before user intent

**Evidence:** S02, F02. The expanded first-use view puts byte, UTF-16, occurrence limits and grammar/ranking controls ahead of paste/load. A ranking selector is present; a post-analysis “show my best 50/100/250/500” recommendation-count control was not observed. Local analysis reports distinct counts for review groups and occurrences, but recommendation count is a separate concept.

**Impact:** users may conflate processing safety limits with how many useful terms to review; they must parse implementation terms before starting.

**Design response:** make paste/load, language/domain, scope, and manual-versus-assisted intent the first decisions. Keep hard safety limits internally, disclose limit outcomes clearly, and expose advanced grammar/ranking after a task choice. If adding Top-N later, it must not silently truncate analysis or misreport coverage.

**Limit:** the >120-group local AI coverage gap was reproduced once. Limit exhaustion, chunked analysis, settings-save failure, or S1/S2 comparative task were not reproduced. The owner’s large-document counts and prior 5,000/10,000 limit observations remain owner-reported, not fresh validation.

### New TF-15 — High — AI Review covers 120 of 433 groups without remainder accounting

**Evidence:** F13. A 17,247-character synthetic text with controlled repeated marker phrases produced 433 Discover review groups (18 pages). In the same local run, AI Review stated “Groups: 120” and local generation reported 120 recommendations; all 120 were selected. The panel did not state “120 of 433”, list the 313 not included, or expose packet pagination/deferred status in that view. The overall Discover count exists elsewhere, so this is not proof that the number is hidden everywhere; the user must reconcile separate counts.

**Impact:** a researcher can mistake one packet for complete AI-assisted review and leave many candidates unreviewed.

**Design response:** show total, included, deferred, failed and remaining counts beside the review action; label the current packet as partial and provide a safe next packet/retry path if supported. Never imply all candidates were reviewed when only a bounded packet was generated.

**Limit:** one synthetic input and the local prioritizer only. No external provider, batching, cancellation, retry or payload export was used. The owner’s specific 2,338-group run remains owner-reported.

### 3. High — Primary tasks use developer vocabulary and receipts

**Evidence:** S01–S24 and F02–F10. Copy includes “UTF-16”, Aho–Corasick, S1/S2 grammar IDs, WP/PR/G gates, SHA digests, IDs, and operational limits in prominent spaces. Some warnings are appropriately explicit about privacy and disabled/unqualified features, but too many terms demand implementation knowledge.

**Impact:** users cannot confidently predict what a setting or decision changes.

**Design response:** name decisions in researcher language; put technical details behind “How this works” or details. Keep exact offsets, model/provider identity, revision and integrity receipts available for audit. Explain terms such as “known form”, “possible new form”, “protected”, “method ranking”, and “temporary session” with one plain-language sentence and example.

### 4. High — Meaning collisions visually favor merging

**Evidence:** S20–S21; the PD example is a true spelling collision between distinct meanings, not proof of a bad duplicate engine. The action hierarchy foregrounds merge preview/survivor relative to the explicit distinct-homonym route.

**Impact:** in a concept curation tool, the user may infer that similar spelling means same concept.

**Design response:** first ask “Same meaning or different meanings?” and compare preferred terms, language, definition/domain/source evidence. Make “keep both meanings” the safe default. Offer merge only after explicit same-meaning choice and show affected expressions/provenance. Do not alter merge mechanics without a separate engineering task.

### 5. High — Source evidence and inspector can compete for space

**Evidence:** S27–S28 showed sticky overlap on desktop. Fresh F03/F12 show the side-by-side source and review panels at a useful early state; they do not disprove the lower-scroll overlap.

**Impact:** an important review decision can be separated from the source rationale or selected item.

**Design response:** keep source excerpt and decision panel in independent scroll regions or stop stickiness before they overlap; preserve exact source jump and group occurrences. Test the selected item and its rationale together at the decision point.

### 6. High — Import, export, backups and session work have different meanings

**Evidence:** S07, S15, S17–S18, S23–S24. Built-in synthetic intake and backup validation worked; the two-column synthetic CSV was intentionally rejected by the bounded allowlist. Presentation exports are not restorable backups, and Phrasebank storage is separate from canonical library backup. No data loss was observed.

**Impact:** the user must learn hidden boundaries to know what can be imported and what a backup protects.

**Design response:** provide clear “Import terminology”, “Export a table”, “Back up”, and “Restore” task entry points; disclose supported formats before selection; show counts for new/duplicate/conflict/skipped items; preview before writing; show a single include/exclude/not-saved coverage summary across Lexicon, Phrasebank, sources, and temporary documents.

**Limit:** current file allowlist and synthetic-only gates are intentional restrictions, not a defect to bypass. No general spreadsheet intake requirement is approved by this audit.

### 7. Medium — Academic Studio needs a clearer document pair and finding hierarchy

**Evidence:** S12–S16 and F07. Existing single and paired advisory workflows, source fixture actions, and manual alignment are useful. The setup is terminology-dense, and full-document alignment coexists with manually paired segments. Earlier synthetic findings included multiple reasons for one passage; retain each reason while grouping the passage.

**Impact:** users may be unsure which text feeds a check, whether an item is advisory, or how to move from alignment to QA.

**Design response:** show the current source and target documents, language, scope, and active review step beside results. Group findings by passage with distinct reasons. Explain that deterministic checks enforce a chosen lexicon/editorial preference, not grammar, translation quality, or scientific truth. Preserve manual pairing and explicit review.

### 8. Medium — Term and relationship language can overstate meaning

**Evidence:** S27–S28 show a lexical trigram score explicitly labelled “Lexical”; local inspector describes link-as-synonym actions. First-pass owner reconciliation correctly withdrew a missing-label hypothesis when the wrapping label was inspected. Embedding computation was never run.

**Impact:** “Semantic Similarity” or “synonym” can be read as meaning equivalence even where only string overlap or a proposed relation exists.

**Design response:** keep method and source beside each score; separate same spelling, similar spelling, lexical variant, and proposed concept relation. Call relations “proposed” until the reviewer chooses one. Show approved/proposed graph edges differently.

### 9. Medium — Dense layouts and narrow reflow need a complete interaction review

**Evidence:** S07/S18/S22 show clipped deep Lexicon content, truncated mapping choices, tiny badges and dense areas at 1280px and 390px. New F11 confirms that the top portion reflows into stacked cards and readable controls at 390×844, but it does not reach the deeper lifecycle/homonym panel implicated in S22. This qualifies the earlier broad “narrow UI is clipped” statement: reflow works in part; deep forms remain unresolved.

**Impact:** users may miss actions or content when navigating long forms, and visual density raises effort.

**Design response:** preserve a readable body-size evidence hierarchy, label the selected item, keep long labels visible, and make any required table scrolling explicit. Check focus and content order when narrowed or zoomed.

**Limit:** no screen reader, full keyboard task, contrast measurement, touch target measurement, enlarged text or WCAG test.

### 10. Medium — Empty-state task paths are not consistently researcher-oriented

**Evidence:** F05–F09 show useful and explicit empty states, but Lexicon says “create first concept” or review local text, Enrichment explains synthetic fixture pathways, and Phrasebank starts with persistence options and policy. F01’s four hubs offer usable orientation.

**Impact:** a new user may not know whether to start with document discovery, importing an existing list, or creating a concept.

**Design response:** keep four hubs; clarify primary next task on each empty state and provide contextual links. In Lexicon, expose Import terminology alongside Create concept without implying unsupported formats.

## What works and should remain

- Four stable hubs and a restrained, consistent visual identity.
- Local-first and session-only defaults with explicit source-retention consent.
- Compact review groups alongside raw occurrences, exact UTF-16 spans, source windows, and original scientific strings/symbols.
- Separate concept and expression identities; partial bilingual records; explicit approval before canonical changes.
- Existing case-insensitive Lexicon lookup option without mutating canonical capitalization.
- Explicit homonym creation pathway and protected-expression handling.
- Manual review and offline local recommendation option; provider/embedding state not silently implied as connected.
- Built-in synthetic import, mapping/loss preview, export-versus-backup distinction, backup validation, and destructive-restore safeguards.

## Owner and Architect feedback, integrated

The detailed claim-by-claim A–H disposition is in [OWNER-FEEDBACK-MATRIX.md](OWNER-FEEDBACK-MATRIX.md). Key challenge points:

- The owner’s goal is appropriate. Top-N recommendations are a separate product choice from safe processing caps; no unlimited-input promise is needed. “Parse once, chunk safely, preserve offsets, and globally aggregate” remains an architecture hypothesis: the synthetic 433-group run confirmed a local 120-group AI-review scope and a user-facing coverage-accounting gap, but did not establish that chunking is the right remedy.
- The owner’s latest counts (2,338 groups and associated span/context figures) belong to the owner’s reported run. They are not independent evidence and should not be repeated as fresh measurements. The live AI Studio session was protected; the separate local synthetic run did not reproduce the owner’s manuscript or counts.
- A synthetic 433-group run confirmed the local AI review limit is 120 groups in this flow, without panel-level remainder accounting. A packet size limit can be a safe implementation constraint; the product must explain included, deferred, failed, and retried coverage rather than imply “all reviewed”. The owner’s specific 2,338-group run remains owner-reported.
- The Gemini HTML/JSON parse error is an owner report. This audit did not trigger a provider request or capture safe HTTP metadata; root cause remains unknown (proxy/route/server/model response are hypotheses only). A configured key is not a verified connection.
- Several owner misunderstandings are already partially addressed: case-insensitive lookup is selectable; the lexical score discloses its method; distinct homonym creation exists; partial bilingual concepts are valid; imports can be performed through the built-in fixture; restore replacement is guarded. The wording and action hierarchy still need improvement.
- Keep meaningful long terms and methods. Do not “fix noise” with a blind word-count rule or broad normalization; protect `p53/P53`, `CD4+/CD4++`, units and Turkish dotted/dotless I distinctions.
- The Architect’s B+ direction merits exploration. C could improve continuity but could impose a manuscript-manager model. A is low-disruption but cannot alone solve trust and scope semantics. Maintain expert escape hatches and temporary document context.

## Six refinement cycles completed

1. **Intent and evidence inventory:** reread the previous full package, seal, actual screenshots/manifest, all updated handoff and feedback; separated old S evidence from new F evidence and owner reports.
2. **Environment comparison:** safely located the actual Brave tab; limited observation because an active document was present; launched the exact branch locally on a new loopback origin with empty store; treated preview source identity as unknown.
3. **Representative journeys:** captured first-use, local synthetic discovery/recommendation, workspace empty states, and a controlled 433-group analysis showing a 120-group AI-review scope; preserved earlier completed synthetic bulk review, Lexicon, QA, alignment, import, backup and restore-preview journeys with their limits.
4. **Challenge of trust, safety, access and failure:** checked broad recommendation behavior on a second small synthetic input; differentiated counts; retained evidence safety, homonym and import protections; treated provider and scale issues as unverified.
5. **Alternative directions:** compared A, B, C and B+ against the evidence; B+ is a hypothesis for later design exploration, not a selected or approved product direction.
6. **Traceability and stop:** mapped each TF-01–14 to follow-up status, traced every owner/Architect section, inspected saved image files, listed remaining unknowns and stopped before Figma or implementation.

## Design alternatives

See [FIGMA-DESIGN-BRIEF.md](FIGMA-DESIGN-BRIEF.md) for a screen/state inventory, minimum coherent design set and observable acceptance criteria. No Figma or prototype was created.

## Limitations and safety

- Brave access worked, but the screenshot API unexpectedly returned a broad accessibility snapshot containing active-source text. No screenshot or source content was saved to audit files or used as evidence, and no further live interaction occurred. No Brave screenshot is included. A hosted preview SHA could not be established.
- New live screenshots are local/empty or synthetic states only; the browser view of the owner’s current AI Studio session was not used as evidence for recommendation quality, provider errors, or record behavior.
- No real Gemini/ChatGPT/Claude call, embedding computation, source lookup, credential check, provider setup, network payload inspection, or response import. Error behavior, full batch accounting, cancellation, retry, stale response handling and semantic equivalence remain unobserved.
- A synthetic >120-group run was performed and confirmed 433 Discover groups versus a 120-group local AI review packet. Cap exhaustion, controlled S1/S2 comparison, save-setting persistence experiment or operation that creates a canonical concept was not performed in the follow-up.
- UI/browser walkthrough only. No tests, build, typecheck, lint, automated qualification, WCAG conformance, user study, domain-scientist review, scientific accuracy, reliability, or production readiness claim.
- Only synthetic data and empty local state were used in new saved screenshots. Previous package screenshots and manifests were copied without edits and separately labelled historical.
