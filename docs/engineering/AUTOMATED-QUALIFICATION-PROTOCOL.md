# Automated Qualification Protocol

Owner-approved operational change, 2026-12-06. Applies to TermForge. Supersedes the manual-only trigger rule for the active explicitly admitted development branch. Does not supersede product, scientific, privacy, release or merge gates.

## Trigger and exact-commit integrity

The existing `.github/workflows/termforge-native-qualification.yml` is the single authoritative qualification workflow. A push to main or the explicitly allowlisted active development branch `ux/tf-owner-usability-01` triggers it automatically. Manual workflow_dispatch remains available for recovery. Future development branches may be admitted by an explicit narrow trigger update; no wildcard qualification of arbitrary branches, forks, tags, or agent-created branches. A new workflow is unnecessary and would risk duplicate jobs or divergent gates.

All jobs, shell commands, SHA-pinned actions, read-only contents permission, checkout credential handling, runner, canonical lock hash, environment, artifact paths/retention and integrity checks remain unchanged. Existing per-ref concurrency and cancel-in-progress are preserved. No secrets, external callbacks, API keys, AI runtime, auto-fix job, privileged pull_request_target, auto-merge or release. The owner explicitly approved this operational exception to the previous CI freeze, not broader workflow changes.

## Architect operating loop

1. Before publication, verify current branch head, base, exact diff, protected paths, and current Actions runs. Keep one writer and one coherent reviewed commit. If qualification for current candidate is active, freeze it; do not intentionally cancel it by pushing.
2. Publish with expected-head guard. Re-read ref and query Actions for the exact new SHA and event push. Do not claim automatic start until an actual run appears. The workflow declaration alone is not execution evidence. GitHub may reject workflow edits or suppress certain API-generated events depending on credential permissions. If no run appears, retain pending status and use the existing manual fallback rather than pushing empty commits, adding broad permissions or bypassing security.
3. Inspect matching run and job steps. When complete, read logs and artifact metadata, retrieve evidence where needed. Record exact commit, run/job IDs, commands, outcomes and counts, lock/source integrity. Canceled/skipped/failed or mismatched SHA is not a pass.
4. On failure, isolate observed root cause via Systematic Debugging, task-appropriate Superpowers and Six-Cycle Iterative Refinement. Preserve safety/test assertions, scientific meaning and approved scope. Repair only evidenced issues, publish a coherent new candidate, re-enter the same push-triggered gate. Do not rerun an old SHA as proof of new code.
5. On success, resume remaining integration acceptance tasks. Full native pass is not visual/accessibility/scientific or Owner acceptance. Require exact qualified tree, authorized merge, main qualification and subsequent Owner synchronization/acceptance as specified in current approved plan. No automatic merge, G4/G5/G6 promotion or NEW-01 initiation.

## Monitoring boundary

GitHub executes tests autonomously. The connected assistant can inspect runs, logs and artifacts and publish guarded corrections when invoked. The connector has no direct new-workflow dispatch action; retrying a job uses the old SHA. Push triggers remove manual dispatch dependency if witnessed. A YAML file cannot awaken a ChatGPT conversation or grant an agent new permissions. Do not claim autonomous continuous monitoring or repair between turns. A separately supported and explicitly configured task/event trigger could provide read-only monitoring; currently no verified event subscription is established. No scheduled writer or unattended repair agent is authorized by this protocol. Stop at genuine blockers and keep a durable current-state pointer.

## Admission and verification

Initial successful product baseline: `c2c7ef4efa3f7aab9bb966e5441620e40f9b6874`, [manual run 47650844239](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47650844239), job 146086296696, all steps green. 121/121 unit files, 607/607 unit tests, 100/100 E2E, 2/2 production performance, dependency gate and lock/source integrity successful; npm audit zero vulnerabilities. Evidence artifact 15988446501, metadata checked, archive not yet inspected in this turn. This is qualification of the prior source only, not of the new workflow.

Initial automatic-trigger candidate: commit containing this protocol and narrow branch allowlist change. Verify exact post-push SHA and actual push run, then requalify it. Do not assume success before evidence. Existing approved B07 integrated acceptance remains in progress.

Six-Cycle decision: (1) remove repeated manual dispatch only; (2) choose existing workflow trigger over second workflow, dispatch token, unbounded branch wildcard or privileged agent; (3) confirm real workflow and connector capabilities, preserve exact qualification body; (4) examine duplicates, cancellation, privilege, stale SHA, unattended edits and quota risks; (5) compare exact workflow bytes outside allowlist, guarded ref publication, observe event/run and all native steps; (6) retain explicit limits and manual recovery, record evidence before completion. No independent review or new-run GREEN asserted before actual verification.

## Operational closure — witnessed automatic qualification

Automatic push-trigger operation proven on branch runs [47652215799](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47652215799), [47655143954](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47655143954), [47657096103](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47657096103) and merged main [47658769412](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47658769412), all GREEN. Qualified main product `c3f2022024006aa2248742e2ed8402584507018f`, PR #8. No manual workflow dispatch needed for allowed pushes. [Technical closure and Owner acceptance](../product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B07-CLOSURE-AND-OWNER-ACCEPTANCE.md) records exact evidence and limits. Future working branches require explicit narrow admission; no background monitoring/auto-repair or auto-merge implied.
