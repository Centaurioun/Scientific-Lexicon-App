# TermForge — independent ChatGPT Round 2

**PARTIAL — mandatory Product Design visual track blocked.** Application baseline: `82493fa4368a8e35373e77250fecd33ad19ef986`. Round 1: `31abe01e399235a4aafa50fbc51a9e469f0263bb`, unchanged. Branch: `design/tf-ux-rethink-chatgpt`. Native Figma: https://www.figma.com/design/XUkfW0WzFVg00EApju1WGm. All populated examples synthetic. No application implementation, provider activation, data authorization or competing-team inspection.

## Track P — BLOCKED, source-based expert fallback only
Product Design index, audit, ideate, research, get-context and user-context guidance read. The plugin requires supported Work mode for this workflow; current Chat has no controllable isolated browser, image-based ideation pipeline or subagent dispatch. No Product Design visual outputs are claimed. The Figma alternatives are separately authored native design specimens, not a substitute for Track P. No prototype implementation or selection gate bypass.

## Independent interaction hypotheses
P1 professional workbench: persistent task navigation; active table, evidence pane, inspector; single action footer. Strong when a researcher must verify a term in context without losing selection. Risk: narrow screens and dense controls; progressively disclose diagnostics.
P2 knowledge grid: object-first lists for concepts, expressions, relation/duplicate queues; saved filters and on-demand inspector. Highest bulk-edit throughput hypothesis, but a novice must understand object taxonomy; evidence may be hidden. Direct Settings remains global. P3 guided research: choose objective, freeze scope, inspect evidence, preview, approve; best for unfamiliar or high-risk tasks, but linear wizard fatigue for frequent experts. Retain safe direct entry to browse/edit and Settings.

## Comparable expert walkthrough (not measured)
Same fixture: 139 concepts, 149 expressions, 14 possible duplicate groups, 19 missing TR (8 selected), synthetic manuscript 42 eligible/12 selected, proposed 3 packets (2 complete, 96 reviewed). The numbers below count major view/action changes in the hypothetical happy path, excluding text entry, waiting, file picker, individual row selection and confirmation typing. They are interaction-cost estimates, not timings or participant scores. No count discounts explicit approval or consent.
| Scenario | P1 workbench | P2 grid | P3 guided |
|---|---|---|---|
| Install and prepare hybrid | Settings → install → load/test → index → build → query (6) | Same (6) | Settings → setup steps → explicit install/load/test/index/query (6–7) |
| Filter/edit one term | Lexicon → filter → select → edit → preview → approve (6) | Grid → filter → select → edit → preview → approve (6) | Task → choose object → filter/select → edit → preview → approve (6–7) |
| Discover manuscript terms | Discover → source/setup → results → evidence → review → preview → approve (7) | Discover → source/setup → result grid → inspector → review → preview → approve (7) | Task → source → scope → candidates/evidence → review → preview → approve (7) |
| Missing TR + possible homonyms | Objectives → scope → evidence → comparison → preview → approve (6) | Saved missing filter → select → compare → preview → approve (5) | Objective → scope → evidence → comparison → preview → approve (6) |
| Proposed library review | Objective → scope/engine → payload → consent/export → results/diff → preview → approve (7) | Selection → review objective → engine/payload → consent/export → diff → preview → approve (7) | Objective → scope → engine → payload → consent/export → diff → preview → approve (8) |
| Bilingual QA | Studio → source/target → alignment → confirm → QA → inspect finding (6) | Studio → source/target → alignment queue → confirm → QA → inspect (6) | Task → inputs → align → confirm → QA → inspect (6) |
| Backup / guarded recovery | Data → backup → select restore → validate → preview → typed confirm (6) | Same (6) | Task → backup → choose scope → validate → preview → typed confirm (6) |
Actual step counts depend on UI implementation, gate state and selection. Library-wide review is not runnable; enrichment synthetic only. P2's saved filters beyond current modes would be new. P3 cannot turn off scientific/consent gates to optimize steps.

## Tree-test and evaluation plan
Recruit purposive researcher, editor/translator, terminology curator, first-time user; balanced counter-order P1/P2/P3. Ask seven identical tasks with synthetic fixture; observe first-choice destination, completion, wrong turns, time, backtracking, evidence visibility, ability to explain actual search method, confidence vs scientific ambiguity; no fabricated results. Critical fail: wrong scope, mistaken model readiness, unconsented transfer, premature canonical approval, forced homonym merge, misrepresented backup. Test keyboard and narrow separately. Work-mode next: audit isolated baseline with bounded screenshots, then actual plugin ideate three visual directions, retain selection gate before build. No live external providers or actual owner records.
