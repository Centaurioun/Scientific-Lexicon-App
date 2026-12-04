# Comparative recommendation — within Codex's two tracks

This compares this team's independent Product Design analysis (P) and Figma exploration (F) only. It makes no comparison to ChatGPT's work and does not declare a cross-team winner.

| Criterion | Product Design track | Figma track | Reconciliation |
|---|---|---|---|
| Evidence | Round 1 source audit; owner screenshot descriptions were not visually inspected then. Round 2 directly inspected five redacted owner screenshots as historical evidence. | Source-informed mockups; no live app capture used | Keep historical owner evidence, current source claims, and visual proposal distinct. No current browser observation. |
| Alternatives | Hub-first, task launcher, hybrid described and compared via journeys | Three editable frames compare the same term/homonym scenario | All remain options until a blind tree test and task comparison |
| Discoverability | Settings and nested-route issues are explicit high-priority findings | Direct Settings and four task groups shown in each design family | Test whether hybrid solves findability without increasing navigation overload |
| Scientific fidelity | Emphasizes evidence classes, ambiguity, human decision and language distinctions | Shows exact/hypothesis/candidate, homonym and gap examples | Preserve labels and protected-history behavior as non-negotiable constraints |
| Model and AI truth | Distinguishes install, runtime, index, search mode and provider readiness | Settings screen depicts these as distinct states | Do not interpret synthetic frame values as a live model readout |
| Safety | Captures import/enrichment gates, consent, backup/CAS/recovery constraints | Proposed whole-library flow visibly separates preview, optional external work and approval | Architecture review must validate transaction contract before implementation |
| Accessibility | Specifies unverified validation plan | Includes one narrow stack and written state matrix | Need rendered prototypes and keyboard/screen-reader/zoom validation |
| Interaction | Journey maps are source/contract informed; not measured | Static arrowed storyboards, not linked prototype | Prototype behavior remains open |

## Recommendation for owner review

Advance **hybrid** to the next design-validation round, with evolutionary as the lower-risk comparator and clean slate as the discoverability stress test. Retain direct links and route behavior. Make Settings persistent and obvious. Organize top-level access around user tasks only if blind tree tests show improvement over the existing hubs; otherwise keep hubs and expose tasks within them. Avoid deciding navigation based only on the current polished mockups.

### Retain

- Concept/expression separation, provenance, source evidence, and human decisions about same/different/unsure meanings.
- Exact + lexical search as default; optional local combined search with explicit model/index readiness and coverage.
- Session/document boundaries and explicit user consent for any external data transfer.
- Backup opportunities, revision/digest/CAS protection, partial failure recovery, and independently stored Phrasebank state.
- All existing routes/deep links and all cross-workspace handoffs unless owner approves a deliberate change.

### Change in a future approved design

- Make Settings a visible destination rather than a search-only intent inside Academic Studio.
- Replace primary implementation terms with task language, keeping technical detail available for method-aware users.
- Present Discover's next action and evidence states before optional ranking or morphology settings.
- Separate task entry for Enrichment from its synthetic-only qualification mode.
- Distinguish table export, backup and restore as separate user jobs with explicit coverage.

### New scope requiring approval and feasibility review

- Whole-library AI review and any Codex integration.
- Broader live-source enrichment, pure semantic search, general arbitrary-file import or combined destructive restore.
- Any change to persistence, external transmission, AI availability, schema or gate status.

## Cost and risk

The hybrid direction adds an explicit Settings destination and task-oriented shell; it may require route grouping, page-entry and responsive work. Clean slate entails the largest navigation migration and retraining risk. Evolutionary has less structural effort but risks preserving the hidden nested-route problem. Whole-library review has substantial privacy, cost, partial-failure and transactional design cost and must remain outside implementation until its contract is approved.

## Six-cycle disposition

Round 2 decision deltas: the five historical screenshots confirmed the visible shell and overloaded qualification vocabulary, but did not prove the reported 0/0 index discrepancy was a defect. This moved Settings into the always-visible shell while preserving the unknown inventory state. Product Design image generation exposed unsafe premature Apply cues and unvalidated Turkish suggestions, so those images were downgraded to composition-only hypotheses. Figma export inspection found missing fonts, incorrect panel stacking and an oversized Turkish text layer; the actual layers were corrected and A–H exported again. Independent critique found A/C/D/G too sparse for their dense-workbench claims and E missing its actual setup/consent form; those high-fidelity weaknesses remain open rather than being treated as resolved by the exports.

1. Needs and constraints grounded in brief/source.
2. Three mental models compared on the same task case.
3. Owner-reported observations separated from source evidence.
4. Scientific ambiguity and safety cases explicitly challenged.
5. Feasibility and effort considered qualitatively; no invented timings.
6. Hybrid is a provisional validation candidate, not a winning approved design.

## Decision rubric for later blind comparison

Rate each direction with the same tasks and participant mix: discoverability, task completion/errors, information hierarchy, truthful engine/status comprehension, scientific-workflow fidelity, privacy/safety comprehension, keyboard/accessibility/reflow, feasibility/maintainability, and feature completeness. Record evidence per criterion; do not infer acceptance from screenshot preference alone. The owner and architect retain final decision authority.


## Round 2 design comparison (Codex tracks only)

Three image ideation directions now add interaction-model comparisons beyond the Round 1 navigation variants:

| Model | Strongest task | Main cost / uncertainty |
|---|---|---|
| Evidence Workbench | Discover and bilingual context review with source and evidence visible beside edits | Persistent panes compete for space and can overload setup |
| Knowledge Catalogue | Returning researcher filters, selects and reviews a populated Lexicon | Context/source evidence risks being secondary; bulk selection needs cross-page scope clarity |
| Guided Research Tasks | First-time model setup, gated qualification and guarded restore | More sequential steps can make expert lookups slower |

Seven comparable scenarios and expert-estimated transition counts are in `PRODUCT-DESIGN-REPORT.md`; they are not measured outcomes. The images contain generated Turkish scientific content and Apply affordances that are not accepted as requirements. Safety, scientific ambiguity and truthful current-vs-proposed status are pass/fail constraints.

## Round 2 disposition

The work still does not justify a final winner. Hybrid task navigation remains a candidate only if it preserves the Knowledge Catalogue's density and the Workbench's evidence continuity. Evolutionary hubs are the strongest lower-cost comparator; Guided Research is the strongest high-stakes gate pattern. A blind tree test and moderated tasks are required before selecting the design. The native Figma prototype links and 1280/390 Round 2 validation remain blocked/partial, so implementation readiness is not certified.
