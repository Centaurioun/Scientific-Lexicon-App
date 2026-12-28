# Verification evidence and limitations

## Baseline checks performed for this review

| Check | Result | Meaning |
|---|---|---|
| `git fetch origin main`; `git show -s 4fad756...`; `git rev-parse origin/main` | Fetched `origin/main` equals `4fad756f14d5707373eb25423456544c89708982` at setup | Pins source; it is a time-specific remote observation |
| `git worktree add -b research/tf-independent-code-review ... 4fad756...` | Isolated worktree created at pinned SHA | Preserves pre-existing App and Lab checkout changes |
| `git ls-files src tests` and directory counts | 253 production files, 207 test files | Inventory, not a claim of exhaustive reading |
| `gh run view 48136788300 --repo Centaurioun/Scientific-Lexicon-App --json ...` | Exact `headSha` equals pinned SHA; run and job `success` | Historical independent CI, observed during this review |
| `gh run view 48136788300 --log` targeted summary | 137 unit files and 713 unit tests passed; 111 Chromium E2E passed; 2 performance checks passed; npm reported 0 vulnerabilities | Log summary of historical run; four dependency-gate subtests were Owner-supplied while the job step was independently observed successful |
| `npm ci --offline --ignore-scripts --no-audit --no-fund` | Exit 0; 104 packages installed from the pinned lock/cache in 3 seconds | Local review-worktree dependency setup; ignored `node_modules/` only |
| `npx vitest run tests/unit/tf-research-03-final-corrections.test.ts tests/unit/writing-qa-bilingual.test.ts tests/unit/fc01-residual-closure.test.ts --maxWorkers=1` | 3/3 files, 11/11 tests passed | Fresh local focused baseline checks; do not treat as the full suite or new adversarial tests |

## Scope of execution

No full local unit suite, browser suite, build, CodeScene analysis, live AI provider request, real-data run, or implementation was necessary for this source review. The three focused existing test files passed locally, but they do not include the new adversarial cases proposed here. Specialist reports record any additional targeted synthetic probes they actually performed. A green historical CI run is not evidence that untested concurrency, malformed-import, or lifecycle cases are safe. Source inspection can confirm a violated contract where the full data flow is visible, but it is distinct from runtime reproduction.

## Publication gate

Before commit, the coordinator ran `git diff --cached --check` (exit 0), `trail check` (no conflicts), and a Markdown local-link target check (20 documents, zero missing local targets). `git diff --cached --stat` showed 20 files and 1,425 insertions; `git diff --cached --name-only` listed only paths under `docs/product-research/04-independent-code-review/`. The documentation package was committed as `20d7feb2ace5872303cc6cdf440099e7449c7c26` and pushed to `research/tf-independent-code-review`. `git diff --name-only 4fad756... 20d7feb...` confirmed those same 20 package paths and no product source, dependency, schema, test expectation, CI or approved decision file. The draft [PR #10](https://github.com/Centaurioun/Scientific-Lexicon-App/pull/10) was verified against `main` with that exact head SHA and 20 added Markdown files. The review branch has not rerun the product's native CI.
