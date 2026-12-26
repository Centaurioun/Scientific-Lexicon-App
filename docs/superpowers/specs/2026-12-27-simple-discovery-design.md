# Simple discovery | One workspace, one reviewed list

[Current audit and reproducible evidence](../../product-research/06-simple-discovery/README.md) · baseline 5ec704f · PR #80

## Intent and choices

An ordinary researcher should be able to paste a paper, start analysis and approve new scientific terminology without learning the internal data model. The owner selected a unified interface with advanced tools available where needed. Retain the working engines and repair their connections.

|Approach|Trade-off|Decision|
|---|---|---|
|Cosmetic cleanup|Low risk, leaves competing eligibility and review flows|Reject|
|One task-led workspace with contextual details|Requires unified selection and target semantics, keeps established contracts|Selected|
|Two permanent modes or full rewrite|Duplicate navigation and state, or loss of qualified functionality|Reject|

Everything below is a proposed implementation choice unless already required by the existing safety contracts. Do not silently enable personal file intake, external inference, storage or scientific auto-approval.

## What appears on screen

1. **Start.** Discover offers a single input with Paste text / Choose file, an example and one primary Analyze action. Show supported formats, temporary storage, active dictionary status and the configured analysis path in plain language. Link directly to the existing import workflow. Keep its qualification limits visible. No forced setup wizard.
2. **Analyze.** Parse and match locally, group occurrences, evaluate suitability, separate known and uncertain items, then prepare a bounded review of the remainder. Report progress with cancel and a safe retry. When a provider is configured, present the actual destination, scope, context to share and billing path for explicit consent before sending. A previous connection is not consent. If unavailable, offer local results explicitly labeled as such. No silent transfer or claim that a model ran.
3. **Review.** Collapse source setup automatically after success. Move focus to the result heading. The working width belongs to the list. Show New, Needs review, Already saved and Excluded counts in unique groups. New opens by default. A clean zero-result state explains where groups went. Technical state is available under Details. Never hide a blocking error or incomplete coverage.
4. **Choose.** A compact toolbar offers search, filters, select page, select all matching and clear. Show the exact selection size, including selections hidden by filters. Rows show the source form, available counterpart, field and frequency. Missing fields stay empty. Open contextual evidence and field decisions on demand, preserve scroll and restore focus on close. Use a stacked layout on narrow screens. Avoid persistent side panels and per-row diagnostic paragraphs.
5. **Save.** Review selected changes together and approve through existing transaction and receipt paths. Distinguish saved, skipped, failed and pending counts. Never discard unresolved decisions on cancel, source edits or navigation without the existing safeguards.

Example Turkish copy: “Metni yapıştır veya dosya seç”, “Analiz et”, “Yeni terimler”, “İnceleme gerekiyor”, “Sözlüğümde”, “Elenenler”, “Seçilenleri gözden geçir”, “Onayla ve kaydet”. Provide equivalent English copy. A filter with no matches should say “Bu filtreyle eşleşen terim yok” and offer to clear the filter.

## One identity-based decision per group

Keep original surfaces, occurrence IDs, source offsets, language, concept identities and snapshot generation/revision. Derive one read-only result projection from the active run and authoritative dictionary. No schema migration. Staging collections do not become active dictionary entries until approved. A failed or stale dictionary read must not be treated as an empty dictionary.

|Condition in precedence order|Destination and action|
|---|---|
|Rejected in this session|Excluded with a restore action, never auto-selected|
|Multiple plausible senses, uncertain alias, inactive collision, mixed evidence or conflicting identity|Needs review. Preserve links and require a human decision|
|Unambiguous active registered surface or variant under the existing matching rules|Already saved. Keep every occurrence accessible. Offer explicit different-sense review|
|Generic prose, grammatical fragment, redundant nested form or academic phrase|Recoverable exclusion with reason or Phrasebank route. Preserve independent uses, technical symbols and meaningful short forms|
|Remaining plausible scientific item|New candidate, eligible for recommendation and advisory review|

Scientific priority does not imply novelty. Never merge by embedding similarity, case folding or abbreviation alone. PD can denote probing depth or Parkinson disease. p53 and P53 remain distinct. An approved new sense requires the existing homonym review. Keep the advanced ability to audit existing entries as a deliberately separate action.

## Scope and failure invariants

- Use stable group IDs for filters, displayed page, recommendations, selection, preview, packet generation and receipts. The paginated view owns the actual page slice. Never approximate it using the first N groups.
- An explicit empty or missing page, filter or subset produces zero targets and no dispatch. A deliberate all-eligible request remains available. Apply eligibility before limits. Distinguish total eligible, currently queued and remaining.
- Explicit review of selected terms always uses that subset. Standard analysis starts from eligible new terms. Preview count and IDs equal actual targets. Explain any ineligible selections before dispatch. Separate target IDs from contextual words that may occur in evidence.
- Bind consent to provider, model, destination, payload, objective and scope. Invalidate stale previews on relevant changes. Reject late responses after cancellation or source replacement. Retry only incomplete groups without duplicating successful work.
- Preserve existing payload caps, RAM-only defaults, protection of expert records, local model controls, backup, transaction and recovery checks. External results remain advisory. Never use owner documents or billable services to qualify the branch.

## Delivery boundaries and acceptance

|Checkpoint|Evidence required before moving on|
|---|---|
|1. Scope safety|Zero filter/page/subset yields no packets. With 53 groups, displayed pages 1, 2 and 3 target exactly the rendered 25, 25 and 3 IDs. Repeat after reorder, filtering and rejection. Verify explicit all and consent invalidation.|
|2. Novelty and selection|Replay audit fixture. No saved term or standalone study in default review. Keep clinical attachment loss and gingival inflammation. Verify conflicting PD, approved aliases, Turkish variants, repeated terms, technical symbols, independent subterms, unavailable dictionary and exact selection counts.|
|3. Results-first interface|First actionable row and bulk controls visible after analysis at 1280×900 and 1440×900. Proposed list width at least 90% of the available content area with details closed. Check 1920 and 390 widths, zoom, keyboard, EN/TR, empty results, large lists and focus restoration.|
|4. Connected review and save|Synthetic provider test proves no outbound request before consent, no known targets, deterministic partial retry, explicit human preview and approval, persistent reload and no duplicate writes after stale or concurrent edits.|
|5. Input expansion and wider navigation|Separately qualify real list intake, aliases, conflict mapping, backup and rollback under G4. Add PDF and DOCX only with bounded parsing, page or paragraph anchors, extraction preview and clear scan/unsupported states. Keep route compatibility and access to specialist tools.|

First usable slice targets the existing admitted text path. It does not complete the real-paper journey. Track Home, Lexicon, Academic Tools, Data Management and Settings against the same progressive disclosure principle. No broad navigation rewrite before the primary task works.

Builder owns component boundaries, responsive breakpoints, rendering optimization and tests within these constraints. Prefer existing shared controls. Test changes must preserve equivalent coverage when visible wording or placement intentionally changes. Verify the final commit with the full native suite and a timed first-use task before claiming usability. Roll back by reverting isolated commits. No automatic merge or deployment.

## Builder check and first baseline probe

Proposed safe default for mixed senses: keep the group unresolved in Needs review, excluded from ordinary bulk approval. Retain per-occurrence links and existing manual resolution tools. Never assign every occurrence to one concept by default. Dedicated multi-sense splitting in one bulk action is outside this first slice.

A read-only 53-group probe used the existing pagination and scope functions with synthetic keys and replicated the panel's first-20 input. Empty active filter produced 53 targets, empty current page produced 20, empty selected subset produced 0. Pages of 25, 25 and 3 groups overlapped the simulated 20-target set by 20, 0 and 0 IDs respectively. This is a function-level diagnostic with a simulated panel input, not a browser or network result. Checkpoint 1 must exercise the mounted UI as well.
