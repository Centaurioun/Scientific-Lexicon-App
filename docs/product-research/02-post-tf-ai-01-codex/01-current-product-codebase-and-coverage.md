# 01 — Current product, codebase and coverage

**Research ID:** TF-RESEARCH-02-CODEX
**Source baseline:** `a679e7d9d2fe3840757f53520d4765db0b36d85c`
**Status:** Complete static research with scoped inspection gaps; no product runtime was exercised.

## Baseline and checkout distinction

The target repository is `Centaurioun/Scientific-Lexicon-App`. An isolated clone was created at `/Users/yusuf/.codex/worktrees/tf-research-02/Scientific-Lexicon-App`; its initial `HEAD` was the exact owner-pinned SHA `a679e7d9d2fe3840757f53520d4765db0b36d85c`, and initial `git status --short` was empty. Remote `main` resolved to the same SHA at inspection. The research branch `research/tf-research-02-codex` was created from that commit. No target-app working changes needed preservation in the isolated clone.

The active conversation checkout is a different repository, `Scientific-Lexicon-Lab`, at `/Users/yusuf/Repos/Scientific-Lexicon-Lab`, `HEAD 8bd9430bf1c980d195e1c8ceb64209c985108ab1`; it had pre-existing changes to `.gitignore` and `AGENTS.md` plus untracked `.claude/` and `.ignore/`. Those files were left untouched. It is not the target application workspace and its dirty state is not part of the application baseline.

The task assignment text itself cites older published reference `68eed47ce406ea56b478a92948e5590624297053`; the owner’s explicit common baseline `a679e7d…` superseded it for this investigation. Conclusions below refer to `a679e7d…` only. Historical qualification reports or other source snapshots are not proof about this SHA.

## Inventory and architecture map

At the pinned tree, `git ls-files` enumerated 720 tracked paths: 251 under `src/`, 205 under `tests/`, 245 under `docs/`, and 19 elsewhere (root guidance/configuration, workflow and other tracked material). The complete sorted path inventory is in [00-pinned-file-inventory.md](agent-reports/00-pinned-file-inventory.md). It is an inventory denominator, not a claim that every path was read. Principal first-party source distribution:

| Area | Files | Role |
|---|---:|---|
| `src/app` | 29 | Next routes, root shell, API/auth endpoints and global style |
| `src/features` | 99 | User workspaces, controllers, providers and panels |
| `src/application` | 52 | Use cases, planners, retrieval and workflow orchestration |
| `src/domain` | 45 | Canonical schemas, policies, evidence and operation contracts |
| `src/adapters` | 11 | Browser storage, NLP, source and matching adapters |
| `src/server` | 8 | Provider transport, local model and SIWC runtime boundaries |
| Other `src/` | 7 | Shared components and types |

The application is a local-first browser workbench. `src/app/layout.tsx` composes locale, AI session, local model, document context, semantic index, review inbox and global search providers. The shell exposes nine destinations: Home, Discover, Lexicon, Terminology Review, Manuscript & Translation Review, Phrasebank, Turkish Word Analysis, Data Management and Settings. The Home route has six task cards. A canonical v2 domain and `LibraryRepository` gateway govern authoritative terminology writes; feature-specific controllers/planners propose operations, and browser storage adapters commit under revision/generation checks. Staging collections, phrasebank and review continuity have separate records/authority boundaries. Provider routes are separate from local semantic inference.

`package.json` declares Next/React, Dexie, Zod, Wink NLP, Aho-Corasick and Transformers.js, plus Vitest/Playwright. Test inventory: 135 unit test files, 58 E2E specs, 8 browser harness files, 3 fixture files and 1 qualification spec. Presence of a test is not evidence it passed on this baseline.

## User jobs and workspace map

| User job | Current route and source ownership | Evidence / status |
|---|---|---|
| Start or resume a terminology task | `/`; `src/app/page.tsx`, `AppHeader.tsx` | Six explanatory cards and route shell confirmed in source. Home has no source-rendered “continue work” summary. No rendered preview. |
| Discover terms in source text | `/extraction`; `features/extraction`, application extraction/ranking/grouping/cart/review | Deterministic candidate extraction, exact source spans, rank modes, grouping, inspector, curation cart and review planning found in source. Runtime and usability unverified. See [A01](agent-reports/A01-discover.md). |
| Curate canonical concepts and forms | `/library`; `features/library`, canonical domain/application | Concept/expression, duplicate/homonym, assertion, metadata, saved review and guarded writes are present. Static pass found an enrichment lifecycle issue; no live data review. See [A02](agent-reports/A02-lexicon-inbox.md). |
| Review missing terminology fields and continue prior work | `/enrichment` plus shared Review Inbox | Bounded task discovery, field coverage and retention models exist. Specific issue and coverage semantics are detailed in A02. No persistence-mode browser exercise. |
| Manage imported terminology before approval | `/exchange`; staging collection, reconciliation, AI review, promotion and backup modules | Separate staging store, five-layer inspector and selective canonical promotion already exist. No creation of either supplied suggestion is needed. See [A03](agent-reports/A03-staging-promotion.md) and [A04](agent-reports/A04-canonical-integrity.md). |
| Check manuscripts and EN/TR pairs | `/writing-qa`; domain QA and alignment, local and optional advisory paths | Exact spans, separate paired/single checks, human-reviewed alignment and advisory labels are source modeled. No real manuscript or editor evaluation. See A06. |
| Retrieve rhetorical academic language | `/phrasebank`; separate phrase/editorial model | Function, register, section and phrase relations are distinct from canonical terms. Preserve this separation; improve contextual entry points only if validated. See A06. |
| Analyze Turkish words and technical forms | `/turkish`; tokenizer and versioned morphology engine | Conservative exact/morphology result types and symbol-aware tests exist. A Unicode canonical-equivalence edge is source-supported but unexecuted. See A06. |
| Configure local/remote AI and search | `/settings`, AI API routes and local model/index providers | Multiple connection modes, explicit caller authorization, consent-bound packets and local indexing exist in code. No external calls or entitlement verification. See A05. |

The shared global search currently retrieves canonical Lexicon entries. It also carries navigation/focus intents for other tasks; those intents do not make those workspaces searchable. This is intentional source behavior, not an established defect. Mobile shell entries are collapsed behind a menu below the CSS breakpoint; accessibility and layout were not observed.

## Coverage ledger

Eight specialist lanes were genuinely dispatched concurrently. Their annexes list exact inspected source/test paths, symbols, findings, reconsiderations and omissions. Primary scope allocation:

| Lane | Primary scope | Annex |
|---|---|---|
| A01 | Discover, extraction, ranking, groups, curation and Discover review | [A01](agent-reports/A01-discover.md) |
| A02 | Lexicon, enrichment, review inbox, Decision Memory, duplicate/homonym policy | [A02](agent-reports/A02-lexicon-inbox.md) |
| A03 | Staging, reconciliation, five-layer inspector, selected promotion, suggestions | [A03](agent-reports/A03-staging-promotion.md) |
| A04 | Canonical v2, write gateway, persistence, backup/recovery and integrity | [A04](agent-reports/A04-canonical-integrity.md) |
| A05 | Provider auth/consent/transport, shared review and local semantic index | [A05](agent-reports/A05-ai-infrastructure.md) |
| A06 | Scientific language, Turkish/Unicode, QA, phrasebank and evaluation | [A06](agent-reports/A06-scientific-language.md) |
| A07 | Shell, navigation, home, search, localization, responsive/accessibility and journeys | [A07](agent-reports/A07-product-ux.md) |
| A08 | Architecture, test oracles, async lifecycle, performance and CI | [A08](agent-reports/A08-engineering-quality.md) |

The coordinator additionally inspected the root/home/shell, global search and locale providers; source inventory; canonical and qualification contracts; current state; TF-AI-01 requirements and G05 handoff; earlier TF-RESEARCH-01 findings/ideas; and key cross-cutting promotion and enrichment lines. Five critical reviewers were engaged; their dispositions are integrated in report 08.

## Evidence boundaries and uncovered work

- Trail was queried first. This isolated checkout has no usable application graph; tool output exposed only two qualification-oracle files. The graph was not regenerated because that creates generated state. Targeted direct source reads followed.
- The source and authored tests were reviewed statically. No build, typecheck, test, benchmark, browser session, preview, assistive technology, live provider request, model download, external corpus, account, private library, manuscript or credential was used.
- No live route, viewport (1440/1280/390), actual accessibility tree, storage failure, provider outcome, hosted Actions run or scientific-language quality was observed. No claim of visual, WCAG, live-provider, production performance, real-data or scientific qualification is made.
- A08 and several lanes explicitly did not read all 251 source and 205 test files line-by-line. All 720 paths were inventoried, but the annexes specify the functions and test assertions actually inspected. Unread implementation surfaces, full test bodies, historical reports and live behavior remain coverage limitations; the inventory is not full code review.
- Sequencing deviation: the user required a complete source inventory before assigning lanes. To begin parallel work promptly, the lanes were dispatched after exact repository/SHA verification and assignment review, and the full `git ls-files` inventory/counts followed shortly afterward. The scope was then reconciled against the actual tree and all eight lanes completed; this timing deviation is recorded rather than represented as ideal compliance.

## Initial independent observations

Before reading TF-RESEARCH-01 recommendations, the coordinator’s source-first pass found: a persistent grouped shell, six Home task cards, a Lexicon-only command palette with guarded route navigation, multiple providers controlling separate persistence and search state, and distinct canonical/staging/review authorities. This weakened an initial hypothesis that the application was only a terminology database with a chat front end. Historical comparison was performed only after this independent mapping; see report 08. The two suggestions supplied in the assignment were necessarily known inputs, but they were independently reopened against current source before disposition.
