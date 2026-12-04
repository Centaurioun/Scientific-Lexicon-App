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

Round 1 inspection covered its three alternatives, six desktop screens, narrow frame, journey board and components page. In Round 2, the coordinator separately exported and inspected frames A–H at 1440×900; saved files are in `figma/round-02/`. These inspections found and corrected missing fonts, foreground/background ordering and an oversized Turkish passage. Round 2 did not validate 1280px or 390px layouts. PNGs are saved under [`figma/`](figma/).

The complete app was not available in an isolated live browser for source-to-mockup comparison. The frames are source- and brief-informed proposals; they do not prove implementation, WCAG conformance, keyboard interaction, or research acceptance. The one covered narrow frame does not represent all narrow states. Prototype connections were not added. Direct Codex provider integration, semantic-only search, live enrichment and general import remain proposals or blocked capabilities, not represented as current functionality.


## Round 2 — design engineering refinement

The existing editable file and all Round 1 pages are preserved. Page `05 — Round 2 design engineering` contains a decision board and eight editable frames A–H: application shell [16:2](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=16-2), Settings [18:2](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=18-2), Lexicon [19:2](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-2), Discover [19:28](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-28), proposed whole-library review [19:54](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-54), Academic Studio [19:78](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-78), Data Management [19:102](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-102), and model/index state map [19:123](https://www.figma.com/design/BUG0h3doeomqv9nqHC5Sbi?node-id=19-123).

R2 revises the shell from four workspace hubs to visible task groups with direct Settings, retains Global Search as a separate utility, and returns to a dense register/inspector pattern for Lexicon. The strongest alternative remains Knowledge Catalogue: it can be faster for experienced curators and bulk filtering. Guided Research remains preferable where synthetic-only gates, external consent or restore require explicit steps. The recommendation is a hybrid hypothesis for owner validation, not an approved design.

### Visual QA and corrections

Actual Figma screenshot exports initially omitted text because fonts had not been loaded in the plugin-created text nodes; in addition, panel fills were at the wrong layer order. The font assets were loaded and assigned to all 192 text nodes on the R2 page, panel rectangles were moved behind the content, and the oversized 54px Turkish passage was corrected to 14px. Frames A–H were individually re-exported and visually inspected at 1440×900 after correction; exports are indexed locally. Frame D still needs closer density/selection-boundary review, and E remains a storyboard-level proposal. Full 1280/390 responsive layouts and Turkish text expansion QA remain incomplete. These are editable native text/shape layers rather than raster mockups.

### Prototype and state coverage

`FRAME-STATE-COVERAGE.md` provides stable frame links and five critical transition storyboards, including model setup to search, Discover to Lexicon, proposed library review, bilingual review and guarded restore. The Figma plugin JavaScript runtime rejected `createInteractionAsync` as unavailable on its Frame node; no linked prototype interactions are claimed. Several error/loading/partial states are contractually described but not yet separate visual frames.

### Limitations

The generated Product Design imagery is separate research and was not imported to Figma. R2 uses only synthetic content. Scientific Turkish content is illustrative and unvalidated. No user tests, screen reader/keyboard execution, full contrast analysis, or WCAG conformance assessment is claimed. See [design-to-code mapping](DESIGN-TO-CODE-MAPPING.md), [frame/state coverage](FRAME-STATE-COVERAGE.md), and [screenshot index](SCREENSHOT-INDEX.md).
