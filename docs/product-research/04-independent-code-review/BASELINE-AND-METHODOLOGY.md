# Independent code review — baseline and method

## Authority and boundary

The reviewed repository is `Centaurioun/Scientific-Lexicon-App` at immutable commit `4fad756f14d5707373eb25423456544c89708982` (2026-12-08, `docs: update TF-HARDEN-01 delivery docs and review inbox store types`). The earlier research reference is `a679e7d9d2fe3840757f53520d4765db0b36d85c`; the hardening comparison reference is `bd490ab256129795d4e1d235f4340bf40d2b08c2`. Those references provide chronology and duplication checks, not authority over the pinned source.

At review setup, `git fetch origin main` resolved `origin/main` to the pinned commit. The pre-existing App checkout was on `codex/tf-ai-01-p0-connectivity` at `55d81468` with untracked `.trail/`; the Lab checkout also contained unrelated local changes. Review work therefore uses the separate worktree `research/tf-independent-code-review` created directly from the pinned commit. No source, test, dependency, schema, or CI files are authorized for modification.

GitHub Actions run [48136788300](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/48136788300) reports `success` for this exact SHA. Its job steps include dependency gate, TypeScript, unit suite, build, production browser performance, native Playwright, audit, and final lock/tracked-source checks. The fetched log shows 137 passed unit files, 111 passed Playwright tests, two passed performance tests, and zero npm vulnerabilities; the Owner supplies the more precise 713 unit-test and four gate counts. This is **historical CI evidence**, not a test executed by this review. Green CI does not prove untested race or tamper cases absent.

## Method

1. Verify repository identity, exact commit, remote head, and working tree. Inventory tracked source, tests, configuration, and documentation before dispatch.
2. Read `AGENTS.md`, the decision workflow, current handoff, approved architecture, and final TF-HARDEN-01 correction records. Use Trail as an index, then inspect the owning source and tests at the pinned commit.
3. Dispatch four independent repository specialists (A1–A4), followed by three independent `AiReviewPanel` specialists (B1–B3), with at most four concurrent specialists. Each receives isolated context and owns a separate report. A fresh adversarial reviewer (C1) follows both tracks.
4. Challenge hypotheses with the Superpowers brainstorming, requesting/receiving code review, parallel-agent, systematic-debugging, and verification-before-completion methods. Use the six project cycles for **intent/scope**, **architecture/semantics**, **evidence/reuse**, **failure/integrity**, **efficiency/delivery**, and **challenge/reconciliation**. They are distinct questions, not repetitive passes.
5. Classify each claim as confirmed runtime defect, confirmed source-contract violation, plausible risk, coverage gap, maintainability opportunity, intentional limit, or resolved/obsolete finding. Keep severity separate from confidence. For actionable findings, state exact source range and a discriminating test. Reconcile reviewer disagreements against source and tests rather than voting.
6. Verify report links and a documentation-only Git diff before publication. The candidate modularization design is subject to Architect and Owner approval; no implementation is authorized.

## Tools and evidence limits

The actual Codex multi-agent runtime accepted explicit `gpt-6-luna` with `medium` reasoning and `fork_turns: none`; no higher-cost subagent tier was used. `trail map` indexed 437 code/test/config files, and `trail ask` supplied source spans. This graph is a navigation aid, not independent proof. `gh run view` read the exact historical run. Reviewers may inspect source and tests or execute isolated synthetic diagnostics; each report records its own execution. No live provider request, real manuscript, paid operation, R4 work, CodeScene execution, or product-code edit belongs to this review.

| Actual Codex subagent | Assignment | Work product |
|---|---|---|
| A1 `a01_integrity` | Canonical integrity, persistence, staging and recovery; FC-R01–03 | [A01](reviews/A01-CANONICAL-INTEGRITY.md) and [coverage supplement](reviews/A01-COVERAGE-SUPPLEMENT.md) |
| A2 `a02_ai_security` | AI provider/server, account, consent, local model and privacy | [A02](reviews/A02-AI-SECURITY-PRIVACY.md) and [coverage supplement](reviews/A02-COVERAGE-SUPPLEMENT.md) |
| A3 `a03_science` | Scientific identity, extraction, EN/TR QA and evaluation | [A03](reviews/A03-SCIENTIFIC-CORRECTNESS.md) and [coverage supplement](reviews/A03-COVERAGE-SUPPLEMENT.md) |
| A4 `a04_architecture` | Nine routes, frontend boundaries, accessibility, performance and CI | [A04](reviews/A04-ARCHITECTURE-MAINTAINABILITY.md) and [coverage supplement](reviews/A04-COVERAGE-SUPPLEMENT.md) |
| B1 `b01_panel_state` | Complete panel state/async lifecycle inventory | [B01](reviews/B01-AI-PANEL-STATE-LIFECYCLE.md) |
| B2 `b02_panel_modular` | Complete panel structural decomposition alternatives and contracts | [B02](reviews/B02-AI-PANEL-MODULARIZATION.md) |
| B3 `b03_panel_parity` | Complete panel behavior/test map and parity gates | [B03](reviews/B03-AI-PANEL-BEHAVIOR-PARITY.md) |
| C1 `c01_adversarial` | Fresh source challenge after A/B reports | [C01](reviews/C01-ADVERSARIAL-REVIEW.md) |

The first wave ran A1–A4; completed slots were reused for B1–B3, never exceeding four concurrent specialist reviewers. C1 started after all seven A/B reports existed. A1–A4 then prepared separate coverage supplements, and C1 received them for final reconciliation. Agents did not recursively dispatch reviewers. The coordinator wrote and verified the integrated documents.

CodeScene figures supplied by the Architect are historical prioritization signals. Neither their exact analysis commits nor the complete latest target list has been established against this pinned HEAD. File size and score alone do not establish a defect.
