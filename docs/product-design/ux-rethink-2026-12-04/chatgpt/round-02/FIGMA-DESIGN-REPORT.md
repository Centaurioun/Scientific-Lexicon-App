# TermForge — independent ChatGPT Round 2

**PARTIAL — mandatory Product Design visual track blocked.** Application baseline: `82493fa4368a8e35373e77250fecd33ad19ef986`. Round 1: `31abe01e399235a4aafa50fbc51a9e469f0263bb`, unchanged. Branch: `design/tf-ux-rethink-chatgpt`. Native Figma: https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm. All populated examples synthetic. No application implementation, provider activation, data authorization or competing-team inspection.

## Independent native investigation
Alternatives A (coordinated evidence desk), B (object-first knowledge grid), C (goal-first guided research) use the same synthetic attachment-level scenario. Native page [alternatives](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=2-1285). A keeps evidence visible and avoids grid-to-inspector context switches; B is strongest for recurring high-volume curation and saved filters; C is strongest for infrequent setup and guarded review. Chosen conditional synthesis: A shell and coordinated panes, B compact tables and bulk selection, C scoped preview/approval. This is a recommendation for Owner review, not a final product decision. Preserved all Round 1 pages.

## Round 2 system
Persistent task rail: Home, Discover, Lexicon, Review & Improve, Writing Studio, Data Management, Settings; direct secondary Phrasebank and Turkish analysis. No route retired. Default status is explicitly labelled, distinct from actual search execution. 33 desktop frames (32 at 1440×900, one 1280×900), one 390px narrow frame, 3 alternative specimens. Six editable reusable components: primary, secondary, rail, selected rail, term row, status notice. 44px explicit primary/secondary/rail height, verified representative instances; some state specimen panels use literal values rather than shared tokens. Two Round 2 variable collections; formal variant sets and full text styles are unfinished. Native text/layers and auto-layout, not flattened raster. PNGs are exports only.
 
## QA and corrections
Rendered all 33 desktop, narrow and 3 alternative specimens; then re-rendered representative changed frames. R1 comparison showed oversized instances and repeated actions. Rebuilt compact action/footer and table. Corrected a Writing notice that exceeded inspector width; changed global status from ambiguous execution to Default; removed mismatched Lexicon query, corrected exact match wording and selected review objective. Native link readback 91 reactions: 58 initial, 32 Settings rail links, 1 proposed review entry. No self-link on Settings. Figma interactive playback, focus, scroll and keyboard not tested. State specimens intentionally simpler; remaining global header/tool links and detailed state components need unification.
 
## Calculated color pairs (sRGB relative luminance)
| Foreground | Background | Ratio |
|---|---|---|
| #1E382F | #FFFFFF | 12.64:1 |
| #54675D | #FFFFFF | 6.04:1 |
| #FFFFFF | #22634C | 7.10:1 |
| #DDEAE1 | #17392F | 10.18:1 |
| #D2DDD4 | #FFFFFF | 1.40:1 |
Text pairs exceed 4.5:1 for representative specified palette; light border is not a sufficient standalone interactive/focus indicator. Require explicit high-contrast focus outline (at least 3:1 adjacent colors), text/status/icon beyond color, visible label, logical tab order, focus restoration on modal close, Escape cancel with dirty guard, keyboard table selection, live announcements with non-disruptive progress, and accessible overflow. No WCAG compliance claim. 1280 search and 390 narrow Lexicon are representative only. Narrow panes stack, preserve selection and return to list. Turkish expansion example rendered in bilingual and Turkish frames, not systematic localization test.

[All frames](FRAME-STATE-COVERAGE.md) • [PNG evidence](SCREENSHOT-INDEX.md) • [components](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=2-17) • [primary journeys](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=2-35) • [narrow](https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm?node-id=2-1252).
