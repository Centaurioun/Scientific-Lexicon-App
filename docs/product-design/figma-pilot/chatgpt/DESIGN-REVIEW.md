# ChatGPT — Discover design pilot
TF-FIGMA-PILOT-01 | 2026-12-02 | Exploratory visual design, not selected or implemented.
Shared brief: ../SHARED-DESIGN-BRIEF.md. Evidence baseline: follow-up audit 4b2a1b5f4fe1dd4cbc1336180f8aae8f9bef46f5. The ChatGPT design was created without access to a Codex alternative.

## Native Figma deliverable
[Open file](https://www.figma.com/design/RmTcvfKQEsKoyhgVdbZitR)
| Frame | Link | Purpose |
|---|---|---|
| Shared setup | [00](https://www.figma.com/design/RmTcvfKQEsKoyhgVdbZitR?node-id=2-26) | Upload/paste, language/domain/scope, top-N view, method, advanced collapsed |
| A Scientific Editorial | [A](https://www.figma.com/design/RmTcvfKQEsKoyhgVdbZitR?node-id=2-101) | Reading-oriented two-column layout, source and details together |
| B Research Workspace | [B](https://www.figma.com/design/RmTcvfKQEsKoyhgVdbZitR?node-id=2-204) | Three-pane simultaneous review, source and selected term inspector |
| C AI-assisted workspace | [C](https://www.figma.com/design/RmTcvfKQEsKoyhgVdbZitR?node-id=2-312) | Method and instruction panel with source, suggestions central |
All four frames 1440×900. Native editable layers, auto-layout and three reusable review-row components (six instances per review screen). Local color/spacing/radius variables; no raster-only mockups. Readback: setup 19 frames/34 text; A 24 frames/70 text/6 instances/2 rectangles; B 26/73/6/2; C 26/69/6/2. Zero image fills in all four. Fonts: A and setup Source Serif 4 + Inter; B Inter + IBM Plex Sans; C Inter. Initial and final renders visually inspected; row height reduced from 66 to 60, occurrence counts labelled, external-only instruction clarified. No UI clipping observed in final desktop renders; not a responsive/keyboard/contrast certification.

## Design judgement (not measured)
A: calm editorial hierarchy, wide list and legible evidence. Less efficient when details become long; needs sticky selection/action behavior or independently scrollable panels in implementation. B: best provisional balance for frequent multi-term review; source, list and inspector remain visible. Risk: narrow display and long term labels require responsive transitions and independently bounded panes. C: external AI status/instruction easiest to discover, explicit disconnect and consent; method panel consumes valuable vertical space and can distract from manual review. Prefer B review structure with A typography/first-use setup and C's optional clearly scoped model control. This is a hypothesis; compare against Codex independently and owner task walkthrough before deciding.
## Safety and coverage
Illustrative same fixture: 433 candidate groups, 120 local-reviewed, 313 not reviewed. Six shown, three selected, existing known term no write, ambiguous PD unchecked, Group A not recommended. Counts are synthetic design data, not new extraction output; no scientific accuracy score. Top 100 and review remaining are proposed future capabilities, not working controls. Source temporary; external model disconnected; no private text/provider request. Preview action is not actual approval or write. 
## Limitations and next design steps
Static native frames only, no interactive prototype, full approval modal, provider connected/error/retry states, Turkish copy, narrow-width layouts or other hubs. Explicitly shown local review versus external method, but keyboard interaction, actual responsive behavior, scientific relevance and all-candidate coverage require later validation. Figma file is editable; screenshots visually inspected via Figma, no standalone PNG binaries committed. No production source edits, live browser, tests, deployment, or Figma AI credit-generating artwork. No new audit or final design selection. Compare with Codex pilot before expansion.
