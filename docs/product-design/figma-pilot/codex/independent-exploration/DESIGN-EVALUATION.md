# TermForge — Codex Discover design exploration

Independent visual exploration of the frozen shared design challenge. This is a design proposal, not an approved product architecture, prototype, usability result, or implementation specification.

## Figma file

[TermForge — Codex Discover design exploration](https://www.figma.com/design/jvo7qDAZ25MgjHHWmZDxNE/TermForge-Codex-Discover-design-exploration)

All four frames are native editable Figma layers at 1440×900. Reusable candidate-row and primary-action components are included. Two base color variables are present; remaining semantic colors are direct fills in this exploratory file.

## Frames

1. [Discover Setup](https://www.figma.com/design/jvo7qDAZ25MgjHHWmZDxNE/TermForge-Codex-Discover-design-exploration?node-id=2-6) — input-first, local-by-default setup, domain and document scope, collapsed advanced settings, and “up to 100 ranked suggestions” separated from processing capacity.
2. [Scientific Editorial](https://www.figma.com/design/jvo7qDAZ25MgjHHWmZDxNE/TermForge-Codex-Discover-design-exploration?node-id=7-2) — source-reading first, with the selected evidence and meaning placed beside a conservative review list.
3. [Professional Research Workspace](https://www.figma.com/design/jvo7qDAZ25MgjHHWmZDxNE/TermForge-Codex-Discover-design-exploration?node-id=9-112) — two-pane triage: queue on the left and selected term/source evidence on the right.
4. [AI-assisted Academic Workspace](https://www.figma.com/design/jvo7qDAZ25MgjHHWmZDxNE/TermForge-Codex-Discover-design-exploration?node-id=8-126) — guided review stages with packet coverage and external-assistance status visible, while review remains a list-and-evidence task rather than a chatbot.

## Shared synthetic fixture

All review alternatives use the same illustrative data from the brief: Synthetic manuscript.md, English, Periodontology; 433 candidate groups; 120 reviewed locally; 313 not yet reviewed. Six examples are shown: Gingivitis (12, known/no action), clinical attachment loss (8, new), bleeding on probing (6, new), Wilcoxon test (3, statistical method), PD (4, ambiguous/two meanings), and Group A (9, document label). Three of those six are selected. No bulk selection is implied for unseen rows. The exact synthetic source excerpt is visible beside the selected clinical attachment loss example.

Local rule suggestions are labelled as such. The layouts do not claim a scientific score, synonym, merge, or external model result. External AI is described as optional, disconnected, and requiring consent; no provider call is represented as having happened. The active document is marked temporary and unsaved.

## Comparison of review directions

| Direction | Discoverability | Reading comfort | Review efficiency | Evidence visibility | Coverage and consent clarity | Data safety | Accessibility risks | Relative implementation complexity |
|---|---|---|---|---|---|---|---|---|
| Scientific Editorial | Clear next task; familiar reading frame | Strongest; long passage and interpretation lead | Moderate; less compact for long candidate sets | Strong; generous evidence and meaning region | Counts visible; external consent is not the screen's focus | Temporary-source status visible | Two columns may need intentional stacking; small supporting labels remain | Medium |
| Professional Research Workspace | Direct queue-to-evidence task | Good for short excerpts; less spacious for extended reading | Strongest for repeated selection and source inspection | Strong; current term and excerpt share a stable pane | All three counts and remainder visible | Temporary document is visible in the navigation rail | Dense queue; wide row content needs responsive treatment | Medium to high |
| AI-assisted Academic Workspace | Strongest sequence and next-step cues | Good for decision text; less reading-led | Strong for guided, bounded review; may slow expert traversal | Strong; suggestion rationale and excerpt are adjacent | Strongest: packet remainder, no model run, and consent requirements are visible | Strongest explicit disconnected-provider and temporary-source language | Category tabs and two-pane layout need keyboard/focus validation and narrow reflow | High |

The three directions use layout, density and task framing to differ; color is a supporting cue, not the main distinction.

## Preferred exploration hypothesis

Use the **Professional Research Workspace** as the initial review surface, with the guided flow's coverage and temporary-document signals carried into it. Keep the four-hub navigation and retain the Scientific Editorial reading treatment as an alternate mode for passage-heavy work. This combines rapid candidate triage with an always-visible evidence source and makes the 120/433 boundary hard to overlook.

This is a design hypothesis, not a user-tested choice. The guided alternative provides the clearest packet/consent story but risks making a resumable research task feel like a fixed wizard. The reading-first alternative is calmer but less efficient for reviewing many groups. A future researcher comparison should test those tradeoffs before selecting a direction.

## Design rationale and assumptions

- One screen is setup; the other three are competing review compositions for the same task state.
- The 433 / 120 / 313 counts are illustrative design-brief data, not a new app run.
- “Local rule” and “new term” describe suggestion provenance/state, not scientific validity.
- Three selected rows are the same three explicit examples in every design; unchecked PD and Group A remain separate decisions.
- The entire manuscript is represented by the prescribed excerpt. Source text is temporary and is not saved by default.
- The “100 ranked suggestions” setting is a view preference after analysis, not a raw processing limit.
- Provider status is disconnected; no Gemini/provider readiness, output, cost, or quota is asserted.
- Technical receipts, detailed settings, additional groups and recovery flows remain outside this four-frame pilot.

## Visual review notes

Four Figma-rendered PNG previews were downloaded locally and inspected at full 1440×900 dimensions. A three-pane first pass was replaced after visual inspection showed the evidence column was blank from overflow and the queue labels were clipped. The final professional concept uses two panes; candidate-row detail strings were shortened so ambiguity and document-label states remain readable. The setup privacy note was shortened to fit its rail. The final screenshots show no unintended viewport clipping in the primary task content.

The export is a static composition review only. This file has no prototype wiring, interactive behavior, narrow-width variant, keyboard-focus proof, contrast measurement, screen-reader review, or participant evaluation. Text is editable and content-bearing groups use a reusable component. Local variable use is limited and not yet a complete design-token system.

## Preview files

- previews/01-discover-setup.png
- previews/02-scientific-editorial.png
- previews/03-professional-workspace.png
- previews/04-ai-assisted-workspace.png

PNG hashes and dimensions are recorded in PREVIEW-MANIFEST.json.
