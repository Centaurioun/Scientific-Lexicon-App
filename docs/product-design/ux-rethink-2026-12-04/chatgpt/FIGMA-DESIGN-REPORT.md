# Track F — native independent exploration
File: https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm. Key XUkfW0WzFVg00EApju1WGm. Created separately from previous files, not copied from P. Three alternative frames: [F-A Catalogue tabs](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-28), [F-B Task launcher](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-45), [F-C Research desk](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-70). F-A preserves four hubs plus Settings, lowers migration cost but relies on secondary menus. F-B makes task selection primary, first-use clarity but repeated navigation for expert editing. F-C makes persistent task rail and selected object inspector primary, direct settings, high-density evidence and action; choose as candidate for this track, not final Owner decision. F-C uses 8 visible destinations; test whether Phrasebank and Review need separate destinations rather than assuming more is better. 

## Native frames
- [Start / choose task](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-116) — existing
- [Global search](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-224) — existing
- [Install / load / test model](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-277) — existing
- [Index lifecycle](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-329) — existing
- [Manage AI providers](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-380) — existing
- [Discover document / scope](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-434) — existing
- [Review recommendations / source](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-483) — existing
- [Review cart / approve](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-539) — existing
- [Browse library / import links](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-166) — existing
- [Find missing EN/TR, role, language, unasserted](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-591) — gated
- [Whole-library quality review](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-648) — new
- [External agent exchange / diff](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-698) — new
- [Writing QA task choice / context](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-752) — existing
- [Phrasebank / editorial profiles](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-805) — existing
- [Turkish morphology / analysis](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-856) — existing
- [Import fixture / delimiter / mapping](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-909) — gated
- [Export presentation](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-965) — existing
- [Data privacy / diagnostics](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-1018) — existing
- [Narrow layout / focus](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-1069) — design requirement
Additional: [AI review and approval](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-539); [State matrix](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-1082); [Task storyboard](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-1091); [Audit reference](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-1111); [Components page](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=1-16).

## Visual system and rationale
Retain baseline scientific green, off-white, restrained caution palette and Inter UI, no marketing decorative imagery. Proposed native token collection with color, gap and radius variables; reusable primary action, navigation row, evidence result and readiness notice. Desktop 1440; narrow 390. Meaningful text status alongside color, distinguish unavailable controls, source and synthetic labels. Settings categories explicit; independent local model/index/provider readiness; no semantic validity claims. Reusable components native; no raster screenshot imported. All examples synthetic. Main buttons and navigation were initially 100px high; component definitions reduced to 44px, but visual verification showed some button instances retained excessive height. Further compact controls, wrap long text, detailed states and focus variants need refinement. Screenshot inspected on Settings before/after correction. No claim of full visual QA for all frames or WCAG compliance.

## State / prototype coverage
Representatives include not-installed, ready runtime with partial index, hybrid fallback, configured provider not authorized, discover approval, synthetic enrichment, proposed library review scope and conflict, read-only writing QA, independent recovery, narrow. State matrix explicitly lists absent/building/partial/stale/ready, error retry, cancellation, storage failures. Not every state has independent screen (installation progress, repair/load/test/unload, no-results, empty/error, detailed duplicate/graph, keyboard focus, transfer preview, import/export and restore substeps). Prototype transitions not connected; storyboard only. No runtime interaction or evidence of usability. Need further native visual QA and detailed state variants. No production changes.
