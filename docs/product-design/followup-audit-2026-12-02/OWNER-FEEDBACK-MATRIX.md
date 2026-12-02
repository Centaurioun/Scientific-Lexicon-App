# Owner & Architect feedback matrix

The source is the owner/Architect critique brief supplied for TF-PD-AUDIT-02. “Agree” means the product need is supported; it does not imply that the proposed diagnosis is confirmed. Fresh evidence is F01–F13. Historical S01–S28 remain the first independent run, as copied in `prior-screenshots/`. Owner-reported large-run and hosted errors are not relabelled as fresh evidence.

## Overall goal

**Agree on the goal.** A scientific researcher should discover and curate terminology, preserve a reusable EN/TR Lexicon, optionally use AI review, and work with writing, alignment and Phrasebank. Task clarity, low repeated labor, source evidence and explicit approval fit the observed foundation. The best direction is a guided but non-rigid layer in the current hubs, with the active document clearly temporary by default.

## A. Discover and capacity

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| Compact groups reduce repetitive occurrence review; raw view and mixed states matter. | Agree; preserve | S03/S25 show grouped and raw views with exact span evidence. F03 keeps source context and review groups side-by-side. Grouping ordinary case variants is useful, but must not normalize scientific symbols or Turkish dotted/dotless I. |
| Review position may reset after action or return. | Unverified | Previous run recorded that returning retained the source/run but reset expanded settings and Manual mode. No follow-up position-after-approve/reject or filter/sort experiment. |
| Top 50/100/250/500 should mean the best relevant recommendations after analysis, not the hard extraction limit. | Agree as product requirement | F02 shows byte, UTF-16 and occurrence caps above input, while no post-analysis Top-N was observed. A separate F13 exercise confirmed AI Review limits the local packet to 120 of 433 groups without panel-level remainder accounting. Cap exhaustion remains untested. This does not justify unlimited input; safe caps can remain behind clear error/coverage reporting. |
| Large source could need block-aware processing with global offsets/grouping/ranking and no silent omission. | Plausible architecture hypothesis; not demonstrated | Current handoff and UI show strict reject/no partial run at limits. No follow-up large run. Define completeness semantics and test cross-boundary terms before assuming chunking is required. |
| Owner’s 2,338-group / 5,096-span scale and save observations describe latest use. | Owner report only | The live Brave session was not navigated or mutated. Those numbers are not repeated as fresh measurements. Earlier successful settings save is a counterexample to a universal save failure. |
| S1/S2, frequency, C-value, morphology and Markdown exclusions are confusing without examples. | Agree on clarity; no comparative quality conclusion | S02/F02 show advanced labels before input. No controlled S1/S2 comparison. Frequency is occurrence count, C-value is a ranking feature, and neither is scientific validity. |

## B. Scientific relevance and recommendation quality

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| Generic prose, study-group labels and nested fragments can receive high prominence. | Confirmed in bounded synthetic examples | Prior S03/S06/S25 plus F03/F12. New local generation: 36 candidate groups, 35 selected; “Group”, “Group B”, “illustrative labels”, heading fragments and nested pieces appeared beside legitimate statistical/procedural terms. “High-priority” labels exceeded the evidence. This is not an accuracy benchmark. |
| The system has poor precision/recall or scientific quality generally. | Not established | No labeled scientific corpus, expert review, or representative-size evaluation. The samples only reveal plausible false-positive burden and trust-calibration risk. |
| Separate domain terms, methods, statistics, abbreviations, phraseology, document labels and noise; avoid blanket length filtering. | Agree as a design requirement to explore | The samples contained both noise-like fragments and meaningful long terms. Treat category labels as user-facing hypotheses unless supported; preserve raw review. |
| Default selected/unchecked behavior should depend on category/evidence. | Open product decision | Fresh local small run selected 35/36. This suggests a conservative shortlist warrants exploration, but no sensitivity/effort comparison establishes the correct default. |

## C. AI Review and embeddings

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| Local heuristic review should be distinguished from actual LLM review. | Agree; existing copy partly does this | F04/F10 says “Local Scientific Prioritizer & Offline Packet Exchange”, “free local computation” and no external calls. The workspace heading still says “AI Terminology Review”; make the execution mode the primary label and describe what an optional provider receives. |
| 120-item packet scope could leave large candidate sets unreviewed. | Confirmed for the local review path; owner’s exact scale remains unverified | F13: 433 synthetic Discover groups, while AI Review reported 120 groups and generated 120 recommendations. No “120 of 433” or remainder accounting appeared in that panel. Owner’s 120 of 2,338 remains owner-reported. Do not imply full coverage. |
| Full coverage, global Lexicon context, packet accounting, cancellation, retry, and dedup should be clear. | Partly confirmed; provider/recovery behavior untested | F13 confirmed incomplete local packet scope at 433 groups vs 120. Show total/included/deferred/failed and affected concepts; retrieve only relevant local context, not the whole library/manuscript by default. Provider batching, cancellation, retry and global Lexicon retrieval remain untested. |
| Gemini “Unexpected token '<'” proves a provider/model failure. | Incorrect as a causal conclusion; report itself unverified | This audit did not trigger a call or inspect HTTP status/content-type. The parse message is an owner report; HTML proxy/route/model response are alternatives, none confirmed. |
| A configured key means a working provider connection. | Disagree | Configuration presence does not prove route access, model response or quota. Use connection/run status only after a safe authorized diagnostic; no credential or live check here. |
| Hide packet JSON from ordinary users while retaining advanced exchange. | Agree | F04/F10 put packet export/import, copy prompt and JSON response inspection beside normal provider choice. A basic “review suggestions” path should lead; manual packet handling can remain in advanced tools. |
| Embedding controls or lexical trigram scores prove semantic equivalence. | Disagree | Historical S27–S28 explicitly identifies lexical trigram; embedding was off and never computed. Similarity is not synonymy. Preserve explicit relation review. |

## D. Lexicon, enrichment and duplicate review

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| “New concept” vs “add expression”, revision and metadata need plain-language help. | Agree | S07/S08 show useful concept/expression structure but UUID-led detail and lifecycle concepts dominate. F05 has an explicit empty state and create-first-concept route; it still uses “concept” without a researcher-oriented example. |
| Case-sensitive lookup means case-insensitive search is absent. | Incorrect | The first audit found a lookup-mode selector; case-insensitive behavior is available as an option. Keep stored case, punctuation and symbols unchanged. |
| Users should not have to enter technical IDs and provenance routinely. | Agree; preserve details for audit | Keep preferred label/EN-TR forms primary; IDs, revision, offsets and receipts behind details. “User-confirmed” must not imply scientific validation. |
| Bulk bilingual addition and concept/expression distinction are broken. | Incorrect / already partly addressed | S07/S08 completed a bilingual expression save through explicit preview. Preserve this. |
| Enrichment returns no matches and is therefore defective. | Not established | S11 found zero synthetic matches in an explicitly offline/synthetic source workflow. No external lookup is available or authorized. Empty results are not proof of faulty enrichment. |
| PD duplicate cluster means concepts should merge or the collision engine is wrong. | Disagree | S20/S21 show a real ambiguity requiring meaning review. Merge visual prominence is a UX risk; no merge was executed and no data-loss or selection bug was established. |
| Distinct homonym action is missing. | Incorrect | Explicit “Create Distinct Homonym Concept” exists with rationale field. The action hierarchy still merits a neutral “same/different meaning?” decision first. |

## E. Academic Studio and Phrasebank

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| Explain single QA and paired EN/TR consistency by user task; distinguish deterministic checks from general grammar/translation quality. | Agree | S12–S14 and F07 present rule-based advisory and manual pair workflows. No semantic translation or scientific validity claim is justified. |
| Multiple warnings on the same passage should be reduced to one reason. | Revise | Group by passage, but preserve each reason (e.g., protected, variant, capitalization, ambiguity). Deduplicating away distinct explanations would reduce auditability. |
| Shared active temporary document context should cross Discover and Studio. | Explore, not assume | Previous run showed return to Discover kept source/run; explicit source/target selection exists. Copying/mode-reset friction needs a task test. Keep retention opt-in and transparent. |
| Alignment should seamlessly feed QA, including split/merge. | Partly unverified | Historical S14 showed proposal review; full split/merge and transfer into paired QA not completed. Design should label the active document pair and review state; engineering capability remains separate. |
| Phrasebank default category may be wrong for every phrase. | Not proven | First report saw Methods as default in the form but no wrong saved classification. F08 shows the category controls and separate save model. Sample-based edits needed to assess category relevance. |
| Phrasebank persistence and canonical backup scopes differ. | Confirmed | S15/S17/S23 show separate optional persistence/portable JSON and canonical library backup. No data loss; the concern is understanding coverage. |
| Add contextual LLM QA / embedding alignment. | Future proposal; untested | No provider or embedding call. Do not use a visual design to imply the capability is active or scientifically validated. |

## F. Data & Recovery

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| “Import terminology” is hard to discover. | Confirmed | S07/S17 show no Lexicon import shortcut and Data & Recovery organizes export/backup before the lower import block. F09 confirms first-use page presents backup prominently. |
| Ordinary EN/TR two-column lists should be importable. | Product need, not current supported behavior | S24 directly showed the original synthetic CSV rejected by an intentional SHA allowlist. Built-in approved synthetic fixture import and mapping succeeded in S17/S18. Do not bypass the gate or claim general CSV support. |
| Excel/DOCX/PDF/TMX intake is included because import UI exists. | Incorrect | The branch documents DOCX/PDF exclusions and TMX deferral; the observed importer is bounded. Design must disclose current supported formats before file selection. |
| “Complete backup” implies Phrasebank and temporary documents. | Incorrect as a claim about current scope; confirmed as a mental-model risk | UI discloses canonical-library backup scope and separate Phrasebank persistence. No restore was executed. A scope matrix would make the limits easier to remember. |
| Actual restore should be part of this audit. | Not required and not performed | Previous audit validated a synthetic backup and canceled before replacement. No owner backup was used. Current audit did not modify records. |

## G. Visual and cross-workspace design

| Claim / proposal | Disposition | Evidence and qualification |
|---|---|---|
| Developer controls dominate Discover before first-use. | Confirmed | S02/F02 show expanded operational and grammar controls before source input. |
| Sticky source overlaps the inspector. | Confirmed historically; not repeated in new scroll capture | S27/S28 are existing saved evidence at 1280×720. F03/F12 only show earlier side-by-side states. |
| Narrow Lexicon layout clips every field. | Overstated | S22 shows deep content clipping; new F11 at 390×844 shows top-level navigation and filters reflow into readable stacked controls. The deep homonym/lifecycle panel was not revisited. Keep the issue qualified, not universal. |
| Technical labels need EN/TR contextual help. | Agree as design goal | Fresh captures show English technical labels on most hubs; Turkish analysis was separately observed in S19. No native-speaker comprehension study. |
| Four hubs should be replaced. | Disagree as an evidence-based mandate | F01/S01 show recognizable task hubs. Clutter is mainly within each hub; preserve four-hub orientation while clarifying subtask journeys. |
| All 18 proposed surfaces require a redesign before user testing. | Disagree | The minimum coherent set is listed in the brief. Start with high-risk decisions/states, not 18 independent page redesigns. |
| B+ is proven best. | Hypothesis only | It combines task clarity with temporary shared context and seems to match current strengths; no user research establishes it. Keep A/B/C in design exploration. |

## H. Known boundaries and identity

| Claim / constraint | Disposition | Evidence and qualification |
|---|---|---|
| App source lineage is at fc6d6cd; historical 335/335 pertains to a different exact engineering commit. | Retained with limits | Updated audit branch head is de5f660; branch diff from first audit is documentation-only. This audit did not repeat engineering qualification. |
| AI Studio preview source SHA is known. | Incorrect | Hosted preview app identity/origin observed; deployed source SHA was not exposed. Do not equate it to local source. |
| Live owner data can be used for synthetic functional tests. | Disagree | Existing Brave preview visibly had active work. It was treated as protected. All content-bearing new work was on the isolated local origin. |
| G4/G5/G6 or scientific/product readiness can be inferred from this audit. | Disagree | This is product-design observation only. G4 remains NOT READY, G5 NOT ESTABLISHED and G6 NOT APPROVED as stated in handoff. |
