# TermForge | From a paper to a reviewed list of new terms

**Current-product audit · 27 December 2026 · baseline [5ec704f](https://github.com/Centaurioun/Scientific-Lexicon-App/commit/5ec704f3161f6a2cb2ebf9385cccfd604c382cdf)**

## Product decision

The owner chose one interface with advanced controls available in context. There is no Standard/Advanced switch. The first task is to find scientific terms absent from a personal lexicon. Researchers should be able to supply a source, initiate analysis and review a coherent list before approving changes. A successful run can legitimately return zero new terms. The first five minutes matter more than exposing every capability.

The owner rated ease of use around 4–4.5/10 and described abandoning the product within five minutes. This is owner feedback, not a population estimate. [Baseline CI](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/52025334909) passed 756 unit and 130 Chromium tests. Passing these tests establishes compatibility with existing expectations. It does not establish task success, scientific accuracy or readiness for real documents.

## Reproduce the observation

Use a fresh disposable browser profile and production build. Set the interface to English. In Library create and approve a concept with the initial expression `periodontal disease`. Verify revision 1. Open Discover, load the following UTF-8 TXT (281 characters without a trailing newline) and choose Analyze locally. No external inference is needed.

> The study investigated periodontal disease and gingival inflammation. Patients with periodontal disease exhibited gingival inflammation. Clinical attachment loss was associated with periodontal disease. Clinical attachment loss and gingival inflammation were measured in the study.

The prior term was created manually. A personal CSV import was tested separately and rejected. The run yielded 28 occurrences in 13 groups, one matched concept, three known occurrences and 25 candidate occurrences. These units are not interchangeable.

|Observed group|Observed count|Proposed treatment in this passage|
|---|---:|---|
|periodontal disease|3|Known. Keep occurrence links and remove from new-term review.|
|gingival inflammation|3|Show as a candidate.|
|Clinical attachment loss|2|Show as a candidate with the original spelling.|
|study, Patients|2, 1|Generic in this passage. Recoverable under exclusions.|
|Patients with periodontal disease|1|Sentence fragment. Keep the evidence, suppress the proposed headword.|
|Clinical attachment, attachment loss, Clinical, attachment, loss|2 each|Inspect nesting. Prefer the complete expression. Independent occurrences or distinct senses can justify separate entries.|
|disease, inflammation|3 each|Assess independent scientific value in context. Avoid a global blacklist.|

These are review expectations for a synthetic example, not a gold standard or proposed canonical records. No automatic translation or definition was validated.

## What the user actually sees

Measurements from the same production run after local analysis. The list was scrolled into view for inspection. Its document position is viewport top plus scroll offset. Heights are CSS pixels. A single browser and language were sampled.

|Viewport|List width|Share of viewport|List starts at Y|List height|
|---|---:|---:|---:|---:|
|1440 × 900|454|31.5%|1424|1203|
|1280 × 900|519|40.5%|1469|1101|
|1920 × 900|608|31.7%|1280|1033|
|390 × 900|322|82.6%|2931|1975|

At 1440 the result document was 3351 px tall. The AI view reached 4588 px. The main region contained 71 enabled button elements after analysis, including offscreen controls. This is a DOM count, not 71 simultaneously visible actions. The narrow measurement had a 396 px body width at 390 px. Investigate horizontal overflow separately.

The source, setup, document settings, counts, priority controls, index state and technical details compete with the result. The three-pane layout in [globals.css](../../../src/app/globals.css) gives context and inspection persistent space. Switching to AI assistance widens the list but adds another workflow above it. The default first focused example was “study”, even though the quality classifier already called it generic prose.

## Defect register and causal trace

|Priority and evidence|Issue and consequence|Correction and observable acceptance|
|---|---|---|
|P0 · reproduced locally|Choose academic phrases only, then AI assistance and Active Filter. The selector says 0 of 13. Ready becomes 13 and local review produces 13 rows. [Scope resolver](../../../src/application/discover-ai-review/scope.ts#L81-L90) widens empty scopes.|Empty or unavailable explicit scope must never expand. No targets, packets, dispatch or cost. Preserve deliberate all-eligible access.|
|P0 · source inspected|[Candidate pagination](../../../src/features/extraction/pagination.ts) uses 25 groups. [AI panel](../../../src/features/extraction/AiReviewPanel.tsx#L288-L296) slices the first 20. The UI describes first 20 but calls this current page.|Use the identities on the displayed page, including later pages and last partial pages. Verify exact IDs across changes in sort and filter.|
|P0 · reproduced locally|Select recommended (11) produces 10 selections. The default AI scope still queues all 13, including the known term and generic prose. This is the all-eligible default, not evidence that explicit subset mode ignored a selection.|Compute recommendations, selected targets, packet preview and review from shared eligibility. If scopes differ by explicit choice, name and count the difference before consent.|
|P1 · reproduced locally|The saved expression is both known-form and New term · High priority. [Quality badge](../../../src/features/extraction/ReviewGroupCard.tsx#L55-L70) derives novelty wording from scientific priority. [Selection](../../../src/features/extraction/ExtractionWorkspace.tsx#L1360-L1374) performs later eligibility checks.|Separate identity, suitability and priority. A known or ambiguous record must never be called new based on importance. Button counts equal actionable IDs.|
|P1 · reproduced locally|[Discover defaults](../../../src/features/extraction/ExtractionWorkspace.tsx) show all candidates and all quality categories. Fragments and broad words compete with technical terms.|Default to the new scientific shortlist. Preserve an explicit exclusion reason and reversible access. Test punctuation, symbols, TR/EN and independent nested terms.|
|P1 · measured|Results require scrolling past setup. Repeated occurrence, group, proposal and storage terminology obscures the task.|First result and bulk controls visible after analysis. Context opens on demand. Measure against the same fixture at all four widths.|
|P1 · intentional capability boundary|An ordinary synthetic CSV containing term,lang and periodontal disease,en was rejected by the reviewed import path. [General intake](../../../src/domain/general-delimited-intake.ts#L31) is disabled. A staged list is not automatically the active dictionary.|Do not bypass G4. Qualify parsing, column mapping, conflict review, backup and approved import. Verify a newly imported alias is used on the next analysis.|
|P1 · intentional capability boundary|[File handler](../../../src/features/extraction/ExtractionWorkspace.tsx#L535-L541) admits TXT/MD/Markdown. A PDF extension was rejected. DOCX rejection follows from code. Real documents are explicitly unqualified.|Keep format limits truthful. Add document-specific validation and source anchors before offering PDF or DOCX. Scans and unreadable documents must never produce false empty success.|

### Where the existing architecture helps

The [analysis entry point](../../../src/features/extraction/ExtractionWorkspace.tsx#L610-L627) passes a library snapshot to the matcher. It already recognizes saved surfaces. The quality layer identifies several kinds of noise. The bulk planner protects against collisions. The missing connection is a consistent decision about which groups deserve attention at each stage. Styling alone cannot reconcile these sets.

The shared workbench has useful field-level review, suitability and conflict controls. Preserve those for disputed entries. Keep transaction checks, receipts, source offsets, language, case, approval and recovery. EmbeddingGemma 2 can support related-term retrieval. Similarity cannot prove concept identity. Local rules and an external language model provide different evidence. Neither may silently approve a record.

## Cross-workspace implications

- **Home and Discover** should converge on intake and recent work. Keep direct routes and navigation guards. Put technical diagnostics behind an explicit request.
- **Lexicon and Data Management** should offer one discoverable “Import terms” path with a visible distinction between staged, reviewed and active entries. Preserve backup and restore access.
- **Terminology Review and Enrichment** can share a conflict and missing-field view. Avoid making ordinary term capture require a second inbox visit.
- **Phrasebank, Writing QA and Turkish analysis** remain reachable as specialist tools. Phrase candidates need separate semantics from scientific concepts.
- **Settings** owns provider, billing path, model readiness and storage preferences. Discover needs a short statement of what will run, where and with which data. A missing connection must not trigger a paid fallback.

These are recommendations. Only the described Discover, Lexicon and import interactions were directly exercised in this audit.

## Six-cycle current audit

Rubric v1 weights: workflow 30%, novelty and filtering 25%, list usability 20%, scientific/user control 15%, clarity 10%. Independent critics examined the same baseline with accumulated evidence. Scores are judgments, not a time series or user study. Threshold 8.0 with no critical blocker.

|Cycle|Focus|Dimension scores in rubric order|Weighted /10|Evidence added or checked|
|---|---|---|---:|---|
|1|Intake|4/5/5/8/6|5.25|File admission and real-document qualification|
|2|Filtering|4/3/5/8/4|4.55|Known versus eligible, empty scope fallback|
|3|Rendered review|4/2/4/7/4|3.95|Four widths, conflicting labels|
|4|Control|5/2/4/7/4|4.25|Selection and AI queue divergence|
|5|Integration|5/3/5/7/4|4.70|Existing collision protection versus late suppression|
|6|Task readiness|5/2/4/5/4|3.95|Zero-filter reproduction and review rows|
|Independent final gate|Current milestone|3/2/4/7/4|3.65|NOT READY for the ordinary researcher journey|

High confidence in the specific observed failures. Generalization beyond this sample is limited. No live provider calls, real manuscript, duplicate canonical write, external disclosure, human usability study or historical regression established. No product changes were made during the audit. Recheck with independent bilingual fixtures and real user task observations before making quality claims.
