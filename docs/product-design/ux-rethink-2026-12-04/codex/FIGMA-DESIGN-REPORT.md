# Figma — Separate visual and interaction exploration

## File

**TermForge — Codex — UX Rethink 01**: [Open editable Figma Design](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi)

Application baseline: `82493fa4368a8e35373e77250fecd33ad19ef986`. The Figma work was created independently from the Product Design direction report. Frames are editable text, auto-layout groups, variables and components; no screenshot raster is used as a UI layer. All examples are synthetic.

## Pages and frames

| Page | Frame | Figma node | What it shows |
|---|---|---|---|
| `00 — Read me` | Cover and evidence boundary | page `0:1` | Scope, baseline, proposal status and unverified areas |
| `01 — Three independent directions` | Keep the hubs, expose the tasks | [`2:3`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=2-3) | Evolutionary, same Lexicon scenario with task links in familiar header |
| same | Start from the job | [`2:31`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=2-31) | Clean-slate task launcher plus next useful work |
| same | Guide within the work | [`2:60`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=2-60) | Hybrid persistent task navigation and contextual status |
| `02 — Recommended screens` | Manage terminology | [`5:14`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-14) | Concept/expression scope, gap task, homonym review |
| same | Settings | [`5:45`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-45) | Local model, derived index and distinct AI-provider readiness |
| same | Find terms in text | [`5:83`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-83) | Source, scope, evidence result classes, run-scoped AI boundary |
| same | Review terminology · proposed | [`5:114`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-114) | Bounded proposed whole-library workflow and approval boundary |
| same | Write & translate | [`5:142`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-142) | Manuscript QA, bilingual review and separate Phrasebank |
| same | Protect your data | [`5:172`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=5-172) | Table export, backup, guarded restore and import gate |
| `03 — States, components & journeys` | 390 · Narrow library list-to-detail | [`7:3`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=7-3) | Narrow reflow concept; not a responsive implementation |
| same | Task journeys and reusable states | [`7:30`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=7-30) | Discover approval, proposed whole-library review, model readiness and statuses |
| `04 — Reusable components & tokens` | Foundations and component specimens | [`8:3`](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=8-3) | Color/spacing variables, primary action, search, partial status and term row components |

## Visual direction and rationale

The directions share one synthetic scenario: `alveolar crest` is missing a Turkish form; `cementum` is a possible homonym whose meanings remain separate. They vary navigation and first action, not merely color:

- **Evolutionary:** four established hubs remain; Settings becomes visible, and task actions become more explicit within Lexicon.
- **Clean slate:** user jobs replace workspace-first navigation; next useful work is secondary to clear task choice.
- **Hybrid (proposed):** a persistent task rail plus in-task feature scope and concise readiness. It keeps the strongest parts of each while exposing specialist tasks.

## Recommended design system

- Light neutral canvas `#F4F6F2`, white surfaces, primary text `#1E382F`, secondary text `#52665A`, deep green action `#22634C`, subtle border `#D2DDD4`.
- Inter UI typography; an optional serif reading treatment is a design proposal informed by the existing token doc.
- 14px body text, 12px base gap, 8px surface radius, visible semantic warning/status copy, and no color-only state labels.
- Figma variables cover canvas, raised surface, primary/secondary text, action, border, base spacing and surface radius. Main action, search, partial-status and record-row components are native editable components.

The existing baseline token values guided continuity; the proposal does not establish contrast compliance. Status colors and text need calculated contrast and accessibility review.

## Interaction map

The journeys on page 03 are explicit storyboards with arrowed steps. The Figma connector did not establish prototype links between screens, so the file is a **static editable design**, not a click-through prototype. The interactions to validate are:

- Discover → evidence classification → selected review → bounded approval → Lexicon.
- Whole-library review proposal → scope and packet preview → optional consent → partial-result review → human approval and conflict check.
- Model install → runtime load → index build and coverage → eligible local combined search, with exact+lexical fallback retained.

## Visual inspection and limitations

The coordinator inspected saved PNGs for all three alternatives, all six recommended desktop screens, the narrow frame, the journey board and the components page. Text is readable at export scale; the narrow screen content fits inside its 390×844 frame. A too-long line on the journey board was shortened after visual review. PNGs are saved under [`figma/`](figma/).

The complete app was not available in an isolated live browser for source-to-mockup comparison. The frames are source- and brief-informed proposals; they do not prove implementation, WCAG conformance, keyboard interaction, or research acceptance. The one covered narrow frame does not represent all narrow states. Prototype connections were not added. Direct Codex provider integration, semantic-only search, live enrichment and general import remain proposals or blocked capabilities, not represented as current functionality.
