# Block 02 — Migration and Recovery Evidence

**Scope:** B2-02 and B2-07 in the recovered Phase C source snapshot at `/Users/yusuf/Repos/Scientific-Lexicon-App-Block02` (no Git metadata). This record distinguishes code-level guarantees from browser verification and local qualification; terminal Architect acceptance remains pending.

## Validation and migration boundaries

- Legacy v1 backups use the frozen strict `termforge-backup` v1 schema and their historical canonical JSON SHA-256 digest. The digest is verified against the original v1 snapshot before migration.
- Canonical v2 backups are separately validated against the strict v2 schema, size/depth/node bounds and canonical digest. Version dispatch is explicit; permissive repair is not used.
- A populated v1 database is not silently migrated at route mount. The application offers a v1 backup, preview and explicit consent before the physical IndexedDB `1 → 2` upgrade. The upgrade rereads and verifies the source identity within the version-change transaction and aborts atomically on mismatch or failure.
- Migration preserves record identities, Unicode surfaces, UTF-16 source spans, assertions, retained documents, runs, provenance pointers, audit and batches. Conservative v2 metadata defaults are used; v1 imported batches are non-replayable.

## Recovery safeguards

- Empty-target restore validates the selected backup, binds approval to its digest, allocates a fresh library generation and advances revision according to the contract. The restored snapshot records the source schema and digest.
- Replacing non-empty data or resetting to empty requires a current backup generated from the exact live library, a download opportunity, explicit user acknowledgment, precise loss preview and typed confirmation. The UI states that the browser cannot establish where a download was saved.
- The authoritative Dexie write transaction rechecks current generation, revision and current backup digest, validates the target backup, checks revision overflow, replaces canonical stores atomically and appends recovery history. Imported batches are marked non-replayable. Phrasebank records are outside the canonical transaction and remain untouched.
- Injected transaction failures preserve the original canonical data. The recovery path does not call `deleteDatabase` or clear stores before replacement.
- Phrasebank canonical concept references are opaque and visibly unresolved after a library generation change; IDs are not silently reattached to restored concepts.
- Selecting or clearing a target backup invalidates prior candidate and approval state. A selection generation prevents delayed reads or validations from superseded files from updating the preview; cancel and unmount invalidate pending work. Recovery receives only the current validated candidate.

## Browser evidence for v1 restore and candidate identity

`tests/e2e/legacy-v1-recovery.spec.ts` uses the frozen synthetic v1 fixture and exercises the actual upload, validation preview, review and restore UI in two isolated contexts:

- **Empty restore:** checks the original v1 digest in the preview and recovery history; schema v2 output; revision advancement; canonical concept and expression identities; Unicode/emoji source text; exact retained occurrence spans; assertions, audit and historical records; conservative `unknown` lexical metadata; generation-bound non-replayable batches; and full snapshot equality after reload.
- **Guarded non-empty replacement:** creates a synthetic current concept, verifies the exact current backup proof, acknowledges the offer, types the displayed confirmation, then replaces the library with the frozen v1 backup. It verifies a new generation and monotonic revision, removal of the old data, migrated records and recovery history bound to the source digest/schema, non-replayable batches, and full snapshot equality after reload.

`tests/e2e/backup-selection-race.spec.ts` deterministically holds file A’s `File.text()` read while B is selected and validated, then releases A. It checks that stale A causes no digest-validation call or preview change and that the digest and actual restored content are B’s. It also clears a second delayed selection, confirms it cannot repopulate the preview, exercises Cancel restore, then selects and restores B.

## Recorded local verification

The following focused checks passed in the current correction pass:

| Command | Result | Exit |
|---|---|---:|
| `npm run test:e2e -- tests/e2e/backup-selection-race.spec.ts` | 1/1 Chromium test passed | 0 |
| `npm run test:e2e -- tests/e2e/legacy-v1-recovery.spec.ts` | 1/1 Chromium test passed | 0 |
| `npm run test:e2e -- tests/e2e/restore.spec.ts tests/e2e/export-recovery-ui.spec.ts` | 2/2 Chromium tests passed (earlier focused pass) | 0 |
| `npm test -- tests/unit/turkish-export-privacy.test.ts` | 1 file / 3 tests passed | 0 |
| `npm run test:e2e -- tests/e2e/backup-selection-race.spec.ts tests/e2e/legacy-v1-recovery.spec.ts tests/e2e/r8-integrated-journey.spec.ts tests/e2e/s7-turkish-advanced.spec.ts` | 4/4 Chromium tests passed | 0 |

The race was reproduced before the production fix: the preview displayed B’s filename with A’s digest. The post-fix deterministic test passes and verifies B’s actual restored record. One intermediate test-harness assertion initially assumed a fixed collection order; it was corrected to assert the preserved identity set, not ordered output.

## Full qualification and checkpoint

Final integrated local qualification passed on 2026-12-02: `npm run typecheck` (exit 0), `npm test` (76 files / 276 tests, exit 0), `npm run test:gate` (4/4, exit 0), `npm run build` (exit 0), `npm run test:e2e` (41/41 Chromium tests, exit 0), and `npx playwright test -c playwright.qualification.config.ts` (2/2 probes, exit 0). Migration/rollback, empty and guarded non-empty restore, reset, concurrency, capacity, hostile-format and privacy cases are represented in those local suites. Protected hashes and the independent candidate archive are recorded in the implementation ledger and external delivery receipt. These checks do not establish operating-system download persistence, production data recovery, cross-browser qualification, or hosted CI results. No hosted CI or remote publication was run.
