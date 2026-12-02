# TermForge — Codex-labelled Discover design exploration

**Status:** Four native editable Figma desktop frames created and visually verified. Design-only exploration; not approved architecture or implemented functionality.

**Provenance:** Executed in ChatGPT using the connected Figma plugin under the explicitly requested Codex-labelled assignment and destination. This is not evidence that the Codex runtime independently performed the work. No ChatGPT comparison design or evaluation was opened.

## Sources and scope

- Shared brief: [pinned brief](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/3a9f59bef01691cf1b3eeb41c0117b432a9cc5df/docs/product-design/figma-pilot/SHARED-DESIGN-BRIEF.md).
- Follow-up audit: commit 4b2a1b5f4fe1dd4cbc1336180f8aae8f9bef46f5, FIGMA-DESIGN-BRIEF.md, FINDINGS-MASTER.json (relevant excerpts), OWNER-FEEDBACK-MATRIX.md.
- B+ remains a hypothesis: task flow within four hubs with temporary document context; not a persistent project manager.
- No new browser audit, software tests, production code, deployment, main change, private manuscript data, external model calls or paid image generation.

## Native design deliverables

[Figma file](https://www.figma.com/design/Ko0MzxPCHKtDRkZM12Kz08)

| Frame | Direct link | Export |
|---|---|---|
| 01 Discover Setup | [1:51](https://www.figma.com/design/Ko0MzxPCHKtDRkZM12Kz08?node-id=1-51) | [PNG](previews/01-discover-setup.png) |
| 02 Scientific Editorial | [1:108](https://www.figma.com/design/Ko0MzxPCHKtDRkZM12Kz08?node-id=1-108) | [PNG](previews/02-scientific-editorial.png) |
| 03 Professional Research Workspace | [1:190](https://www.figma.com/design/Ko0MzxPCHKtDRkZM12Kz08?node-id=1-190) | [PNG](previews/03-professional-research.png) |
| 04 AI-assisted Academic Workspace | [1:284](https://www.figma.com/design/Ko0MzxPCHKtDRkZM12Kz08?node-id=1-284) | [PNG](previews/04-ai-assisted.png) |

Native construction: 1440×900 each; 243 editable text nodes across the four frames, eight local main components, 25 instances, semantic color variables, Auto Layout for action components and status labels. Main components are positioned separately from screens. Fixed desktop composition is used for larger panels; this is not a responsive component library.

## Design decisions

Setup starts with a loaded synthetic manuscript and prominent upload/paste actions. Language, domain, scope and local vs external assistance are explicit; Top 100 is a post-review recommendation preference, not an extraction limit. Advanced controls are collapsed.

All review alternatives use the same synthetic English periodontology excerpt, 433 candidate groups, 120 reviewed locally, 313 not yet reviewed, 6 shown, and three checked groups: clinical attachment loss (8), bleeding on probing (6), Wilcoxon test (3). Gingivitis (12) is known/no action; PD (4) has two possible meanings and is unchecked; Group A (9) is a document label and unchecked. Clinical attachment loss is the active evidence. Counts are illustrative, not a new run. The coverage bar uses 120/433 rounded to 28%. No scientific score, automatic synonymy or merge. Only explicit selection proceeds to preview. Source excluded by default. No unseen rows selected.

## Comparative evaluation

Qualitative design judgement, not participant measurements or usability scores.

| Criterion | A Scientific Editorial | B Professional Research | C AI-assisted Academic |
|---|---|---|---|
| Discoverability | Strong reading-first mental model | Clear direct review task | Guidance helps novice; more decisions visible |
| Reading comfort | Best, larger source typography | Smaller excerpt but readable | Smaller context due to third pane |
| Review efficiency | Adequate, category labels; inspect selected term | Best for repeated scanning; reasons on every row | Guidance competes with candidate review |
| Evidence visibility | Large source + selected sentence | Stable selection/evidence/impact inspector | Evidence next to guidance and candidates |
| Coverage/consent | Coverage explicit, no external run | Coverage explicit, no external run | Strongest provider/consent/transmission disclosure |
| Data safety | Explicit preview and retention guardrail | Same, with reason per row | Same, plus no provider execution affordance |
| Accessibility risk | Large text, but horizontal split and compact controls | Dense labels/rows; keyboard and zoom not tested | Three columns and reading order need care |
| Implementation complexity | Moderate | Moderate; table and inspector state | Higher; provider configuration and consent state |

**Preferred direction: B** as the normal manual/local review workspace. A is a useful optional reading-oriented layout; C is a conditional guidance/provider panel, not an always-on chatbot. Do not force all three into independent permanent workspaces. Keep stable source evidence, category/reason, coverage and explicit preview together.

## Verification and limitations

First full screenshots revealed approval-footer offsets and oversized buttons. Corrected footer local coordinates, main/instance button heights (42px), B row heights (70px), and moved main components out of the screen area. Rechecked all four rendered screenshots at 1440×900; no visible footer clipping or vertical out-of-bounds descendants in the final structural check. Final exported PNGs are synthetic-only. Local sandbox could not resolve the Figma export host; PNGs were transferred directly from Figma screenshot data to GitHub rather than saved as local files. No private source or credentials were transferred.

These are static editable designs: preview, filters, raw occurrences, provider setup, and advanced details are depicted, not functional. The actual save preview is not separately drawn because only four frames were authorized. Sentence location is exact within the supplied excerpt, not an invented full-document offset. Selected-term explanation is visible in A/C; per-row reasons are visible in B. The selected concept itself is not scientifically validated. Real provider status is unverified; the safe disconnected state is an illustrative default. Exact outbound packet content, status/cost, recovery, full decision preview, keyboard/focus, Turkish text expansion, responsive behaviour, large-data interaction and WCAG conformance require later validation. No usability superiority established. Typography and restrained green palette are independent design choices; no external library components were imported to preserve the original visual language.

Stop at this pilot. No implementation approval implied.
