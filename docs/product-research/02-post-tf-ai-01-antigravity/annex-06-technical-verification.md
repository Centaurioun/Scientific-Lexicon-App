# Annex 06 — Technical Integrity Adversarial Verification (Cycle 4)

**Verifier:** `@tech-verifier` · **Pinned commit:** `a679e7d9d2fe3840757f53520d4765db0b36d85c` (HEAD confirmed)
**Method:** static source tracing in `src/`. `node_modules` is absent, so no runtime/test execution was done; anything needing runtime stays NEEDS-EVIDENCE.
**Dispositions:** CONFIRMED · DOWNGRADED · FALSIFIED · NEEDS-EVIDENCE.

> **Scope gap:** `annex-05-ai-providers-consent-semantic.md` does not exist in the directory at verification time (only 01, 03, 04, 05, annex-01..03 are present). Its claims could not be verified. Disposition: **NEEDS-EVIDENCE (report missing)**.

## 1. Summary table

| ID | Claim | Disposition |
|---|---|---|
| TF2-AG-F-101 | chunked fallback algorithmVersion differs | CONFIRMED literal; **DOWNGRADED** (practically unreachable, Low) |
| TF2-AG-F-102 | English-only wink model on TR text | NEEDS-EVIDENCE (honestly labelled hypothesis) |
| TF2-AG-F-103 | `e.g.`/`i.e.` split | NEEDS-EVIDENCE (tokenizer behaviour unproven) |
| TF2-AG-F-104 | runtime not performed | CONFIRMED (coverage statement, not a defect) |
| TF2-AG-I-101/102/103 | decompose / centralize version / expand abbrevs | I-102 CONFIRMED; I-101 not a technical defect; I-103 NEEDS-EVIDENCE (depends on F-103) |
| TF2-AG-F-201 | stale `hydratedGeneration` closure | CONFIRMED defect, **DOWNGRADED** impact (Low) |
| TF2-AG-F-202 | Enrichment disconnected from ReviewInbox | NEEDS-EVIDENCE (see §3) |
| TF2-AG-I-201/202 | consolidate / opt-in affordance | I-201 product decision (out of technical scope, risky); I-202 CONFIRMED as UX only |
| SUG-01 / SUG-02 | redundant suggestions | CONFIRMED (files exist, store has BroadcastChannel sync) |
| TF2-AG-F-301 | Turkish case folding in staging reconciliation | CONFIRMED mechanism; **DOWNGRADED** (advisory-only), remedy **UNSAFE as written** |
| TF2-AG-I-302/N-301/N-302 | cross-page select, delta reconcile, preflight | NEEDS-EVIDENCE / possibly already partly present (§5) |
| TF2-AG-F-401 | unchecked `.put()` on knowledge tables | **DOWNGRADED** to hardening; not a reachable defect |
| TF2-AG-F-402 | no cross-tab commit channel | **DOWNGRADED** to documented design boundary / improvement |
| TF2-AG-I-401 | O(N) snapshot read per apply | NEEDS-EVIDENCE (no measurement); remedy risky |
| TF2-AG-I-402 | guarded writes for knowledge tables | CONFIRMED as hardening; remedy has a correctness trap |
| TF2-AG-F-801 | domain → application/adapters imports | CONFIRMED, **count overstated/imprecise** |
| TF2-AG-F-802 | application → feature import | CONFIRMED (type-only) |
| TF2-AG-F-803 | vitest node vs DOM harness | DOWNGRADED (config fact true; "defect" framing is a choice) |
| TF2-AG-I-801/802, N-801 | ports, boundary gate, E2E sharding | I-802 CONFIRMED valuable; I-801 over-scoped; N-801 NEEDS-EVIDENCE |

## 2. Detailed verification

### TF2-AG-F-401 — DOWNGRADED (hardening only)
- Source confirmed: `dexie-library.ts:670-673` uses `put()` for evidence/relations/domainProfiles/decisions; concepts/expressions use revision-checked `modify`; provenance uses `where().modify()` with a count check (`:661-668`).
- Falsification: the rows reaching `put()` come only from `updated*Map`s in `changes-knowledge-handlers.ts` (e.g. evidence at `:294`, decisions `:327`, `:348`). Those handlers build `updated` from `existing` already read from the snapshot, and return an `invalid`/`stale` error if absent. The snapshot is read **inside** the same `rw` transaction, and the `meta.libraryRevision` CAS fails the transaction on any concurrent writer. So `put()` can only overwrite a row that was just read in the same transaction; no reachable silent insert/overwrite was shown. The report's own wording ("an internal logic bug … would") concedes this is defence-in-depth.
- Also note `updatedAssertions` exists in `TransitionOutcome` but `dexie-library.ts` has no `updatedAssertions` write (only `createdAssertions`, `:619`). The report missed this. **Needs evidence**: either no handler populates it (dead field) or an update path silently drops. Verifier should check `changes-lifecycle-handlers.ts` before F-401 is closed. Potentially higher-value than F-401.
- Remedy risk (I-402): Dexie `modify(obj)` assigns the provided keys; it does **not delete keys absent in `obj`**. Evidence `supersededById` clearing or any optional-field removal would silently leave stale values. Use `modify(fn)` replacing all fields, or `put` after an explicit `get` + existence check + revision/`updatedAt` check. The existing provenance `modify(prov)` has the same latent trap and should be tested.
- Missing negative tests: updating a nonexistent evidence id; supersession-cycle rejection; unset optional field round-trip; rollback atomicity when the 3rd of N updates fails.

### TF2-AG-F-402 — DOWNGRADED
- Source confirmed: `notifyRevisionCommitted` only calls in-instance listeners (`dexie-library.ts:363-367`).
- Falsified framing as defect: `src/features/extraction/concurrency-controller.ts:138-143` states explicitly this is an intentional scope boundary and that other tabs are protected by IndexedDB transaction atomicity and CAS `stale`/`conflict`. Stale UI cannot cause a lost update.
- Overstated: "Existing functionality mistakenly implied absent" — the repo already uses `BroadcastChannel` for staging (`staging-collections-store.ts:1570-1582`, consumed at `StagingCollectionsWorkspace.tsx:305-314`) and semantic index (`semantic-index-coordinator.ts`). A library channel would be a consistent extension, so it is a valid *improvement*, but not a defect.
- Remedy risk: a canonical-library broadcast must carry only `{revision, generation}` (no content), must fail closed when `BroadcastChannel` is unavailable, and must trigger a reload via the authoritative snapshot, never apply payloads from the message. Replace/restore/migration paths must also emit it. Self-echo and generation-change (restore) handling need tests.
- Missing negative tests: two-tab commit → second tab shows stale notice not silent overwrite; restore in tab A while tab B holds a pending approval (approval digest must be rejected by generation check).

### TF2-AG-I-401 — NEEDS-EVIDENCE
- Source confirmed (`readSnapshotInsideTransaction`, `new Set(audit.map(...))`). No measurement or library-size threshold is given. Replacing full-snapshot evaluation with targeted lookups would break the `evaluateChangeOnSnapshot` purity contract and duplicate-policy verification (`verifyBatchDuplicatePolicy` needs the full concept/expression index). This is a high-risk change to the single write gateway; do not accept without a benchmark and a differential test proving identical outcomes versus the full-snapshot path. Recommend downgrading to "measure first".

### TF2-AG-F-101 — CONFIRMED literal, DOWNGRADED
- `extraction-chunked.ts:714` fallback is `'${grammarMode ?? 's1-grammar-1'}+exact-boundary-v1'`, while `EXTRACTION_ALGORITHM_VERSION` = `${CANDIDATE_GRAMMAR_VERSION}+${MATCH_BOUNDARY_POLICY}` with `MATCH_BOUNDARY_POLICY = 's1-boundary-v1'` (`domain/extraction.ts:7`). The strings do differ.
- Reachability: `algorithmVersion` is set from every non-blank block's `analyzeText` result (`:575`). Input is rejected if whitespace-only (`:432`). The fallback fires only if every block is blank-skipped, which cannot occur for non-blank text unless block partitioning yields only blank slices. Treat as dead-code inconsistency, Low. Remedy (import the constant) is safe, but a unit test asserting `run.algorithmVersion === EXTRACTION_ALGORITHM_VERSION` for chunked and single paths is the right acceptance test, plus provenance consumers must not rely on the literal.

### TF2-AG-F-102 / F-103 — NEEDS-EVIDENCE
- F-102 is labelled hypothesis; no Turkish fixture demonstrates degraded output. Cannot be a defect claim without a golden-output comparison.
- F-103: the claim assumes `e.g.` yields a standalone `.` token with `prev === 'e.g'`/`'g'`. In `shouldSplitAfterSentencePunct` the lowercase single-letter case is only exempted for `[A-Z]`; whether wink tokenizes `e.g.` as one token or splits is unproven here (no runtime). Not demonstrated. Required: tokenizer-level probe with `e.g.`, `i.e.`, `Fig. 2`, `p. 5`, `vs.`, `0.5`, decimals and Turkish `Dr.`, `Prof.`, `vb.`, `ör.`. Adding abbreviations blindly (I-103) risks suppressing real sentence ends (e.g. "…was used in vitro. Next"); require negative tests.

### TF2-AG-F-201 — CONFIRMED, DOWNGRADED
- `persistIfOptedIn` is `useCallback(..., [])` (`ReviewInboxProvider.tsx:250-251`) yet reads `hydratedGeneration` state (`:237`), initial value `null` → `'none'`. Closure staleness is real.
- Impact is bounded: the follow-up `read()` is used only to resync `persistenceMode` and `storeEpoch`; rows with a mismatched generation are skipped via `continue` and counted (`review-inbox-store.ts:835-838`) — not deleted. So the symptom is wrong-generation discard counts and possibly misleading notices, not data loss or epoch desync. Remedy: read generation from a ref (as done for `persistenceModeRef`/`storeEpochRef`) rather than adding the state to deps (adding it would recreate the callback and may re-trigger dependent effects). Required test: EPOCH_CONFLICT after hydration with non-null generation; assert read called with the real generation.

### TF2-AG-F-202 — NEEDS-EVIDENCE
- "Completely disconnected" is a strong claim; no absence-grep or provider-usage trace was provided in the report beyond the component. Verifier grep found no `ReviewInbox` reference in `EnrichmentWorkspace.tsx` imports in the lines checked, which is consistent but not proof across `src/features/enrichment/`. Whether coverage receipts *should* be emitted for enrichment (a different review surface with a different commit model) is an owner decision. I-201 (consolidation) is a large product-scope change and should be Deferred pending approval.

### TF2-AG-F-301 — CONFIRMED mechanism, DOWNGRADED, remedy UNSAFE as written
- Confirmed: `makeCaseInsensitiveAdvisoryKey`/`normalizeComparableSubject` (`staging-reconciliation.ts:184-190`) use locale-free `.toLowerCase()`; `'İ'.toLowerCase()` → `'i̇'`, `'I'` → `'i'`.
- Overstated: these keys feed only the **advisory** index (`byAdvisoryLower`, `:240`, `:1004`) that emits "Protected case/symbol distinction … (not merged)" notes, and subject-field comparisons. Duplicate/identity detection already uses language-aware `computeConservativeDuplicateKey` with `toLocaleLowerCase('tr')` for ordinary Turkish words (`duplicate-policy.ts:102-120`), explicitly refusing to fold symbols/abbreviations. The finding is a false-negative of an advisory note, not an identity or merge failure. Severity Medium is overstated; Low–Medium.
- Remedy hazards: (1) the advisory key function has **no language parameter**, so a `tr`-only fold needs an API change; (2) applying `tr` fold to English/mixed text maps `I`→`ı`, which would make "IL" ≠ "il", and could cause false merges/notes for acronyms (the domain deliberately treats case/symbols as distinct — e.g. `CAL`, `pH`); (3) NFC normalization of a *key* must not alter stored original expressions (AGENTS.md: preserve original expressions); (4) the advisory index must stay symmetric on both canonical and staged sides.
- Safer remedy: reuse `computeConservativeDuplicateKey` per row language, keep non-ordinary tokens exact, and never fold across `İ`/`I` for unknown/mixed language.
- Missing negative tests: `"IL-6"`/`"il-6"` and `"pH"`/`"PH"` must NOT be reported as the same; English `"IS"`/`"is"`; mixed-language row; `İ` with precomposed vs decomposed (NFC/NFD) input; the line-526 definition comparison (definition text is free prose — folding there changes duplicate-definition semantics) and line-1366 `normalizedSurface` (check how that value is later consumed before changing, since it may be a stored/digested field; changing it could alter digests → CAS/idempotency).

### SUG-01 / SUG-02 — CONFIRMED redundant
Both files exist (`src/features/exchange/StagingCollectionsWorkspace.tsx`, `src/adapters/storage/staging-collections-store.ts`) with `BroadcastChannel` sync and epoch guards. No missing base capability found. I-303 (capability index) is process tooling beyond the repo scope; `.trail/` already exists. NEEDS-OWNER-DECISION, not a defect.

### TF2-AG-F-801 / F-802 / F-803
- F-801: confirmed, but the cited set is imprecise. Matches under `src/domain/`: `review-comparison.ts:1` (**type-only** adapter import), `review-exchange.ts:14` (**type-only**), `staging-collections.ts:26` and `duplicate-policy.ts:1-4` (**runtime** import of `classifyReviewGroupSurface`, `REVIEW_GROUP_CASE_POLICY_VERSION` from `@/application/review-groups`). Total 4 import lines in `src/domain/`. Only the two runtime imports create a real cycle risk; the type-only ones are erased. The report should separate them. Remedy: move `review-groups` classification into `domain/` (it is pure domain policy) rather than introducing ports.
- F-802: confirmed (`curation-cart.ts:42`, type-only `RetainedRunMeta`). Trivially fixed by moving the type; low risk.
- F-803: config facts verified (`vitest.config.ts` `environment: 'node'`; `playwright.config.ts` `workers: 1`, `fullyParallel: false`; 8 files in `tests/browser`, 58 files in `tests/e2e`). Calling it a "defect" is a framing choice; a deliberate node-only unit tier with Playwright browser tests is a legitimate design.
- I-801 (13 imports, application→adapters): count verified (13). "Ports for all" is over-scoped; AGENTS.md prohibits introducing architecture without a justified need. Prefer I-802 (a boundary gate with an allow-list baseline of existing violations that fails only on new ones) and fix the two runtime domain→application imports.
- N-801 (parallel E2E): NEEDS-EVIDENCE. Per-worker IndexedDB is origin-scoped; parallel workers in separate browser contexts are isolated, but tests that depend on cross-tab/BroadcastChannel (g04, g03 idb specs) and fixed ports/serial gates may break. Do not shard without a flake audit.

## 3. Existing functionality mistakenly proposed as new
- F-402 / any cross-tab sync: BroadcastChannel already used for staging and semantic index; extend that pattern rather than invent one.
- F-301 remedy: Turkish-aware folding already exists in `duplicate-policy.ts`; reuse instead of new fold logic.
- N-301 (delta reconcile): needs a check of `staging-reconciliation.ts` for existing `workingDigest`-based memoization before accepting as new.
- I-302: verify whether `StagingPromotionAndAiPanel` already offers "select all matching" before proposing it.

## 4. Omitted technical areas / additional tests
1. `updatedAssertions` write gap (see F-401) — highest-priority open check.
2. Atomic rollback proof: mid-batch failure at op K of ≤250 leaves tables, `batches`, and `meta.libraryRevision` untouched.
3. Replay/conflict matrix: same `batchId` + same digest vs different digest across generation change.
4. `.modify()` partial-field semantics (providers of optional-field clearing).
5. Backup validation negatives: `__proto__` keys, depth 33, 2,000,001 keys, digest mismatch, v1 backup into v2 with wrong consent digest.
6. Derived semantic index: untrusted row with wrong buffer length/NaN/Infinity must be discarded without touching canonical DB.
7. Annex-05 areas (AI provider consent, API-key handling, semantic index privacy) — unverified because the report is missing.

## 5. Net effect
No finding was FALSIFIED outright. Two defect-class findings (F-401, F-402) are downgraded to hardening/improvement; F-201 and F-301 are real but lower impact than stated, and the F-301 and I-402/I-401 remedies need revision before approval. F-102, F-103, F-202, I-401, N-801 lack runtime or call-chain evidence.
