# 04 — Architecture, Performance, Security, and Data Integrity (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** Structural maintainability and monolith forensics, 5-database IndexedDB architecture and cross-store consistency (`SUG-02` deep audit), runtime performance bottlenecks, SIWC/API security boundary review, local EmbeddingGemma 2 execution profile, and test-suite oracle quality forensics.

---

## 1. Structural Architecture & Monolith Forensics (`CONFIRMED-SOURCE`)

TermForge's core architectural layering (`src/domain` → `src/application` → `src/adapters` → `src/features` → `src/app`) is conceptually clean and preserves an important invariant: **canonical Lexicon mutations flow exclusively through `proposeChange` → `approveChange` → `applyChange`**.

However, rapid sequential feature delivery (`FC01–10`, `TF-OU-01`, `TF-AI-01 G01–G05`) produced **severe vertical monolith accumulation** and **copy-paste divergence**:

| Structural Metric | Measured Value (`CONFIRMED-SOURCE`) | Engineering Risk |
|---|---|---|
| Total `src/` size | 251 files / **137,060 LOC** | High cognitive surface for single-writer maintenance |
| Files ≥ 1,000 LOC | **42 files** (16.7% of all source files) | Frequent merge conflicts, brittle state coupling, slow IDE typechecking |
| Files ≥ 2,000 LOC | **9 files** (top 12 = 31,676 LOC = 23.1% of `src/`) | Impossible to reason about side-effect invariants locally |
| Duplicated AI Review UI panels | **8,581 LOC across 3 files** (`AiReviewPanel.tsx` 3,992 + `SavedLexiconAiReviewPanel.tsx` 2,513 + `StagingPromotionAndAiPanel.tsx` 2,076) | Every bug fix (consent binding, queue cancellation, coverage counting, stale guard) must be applied 3× — and already diverged (`TF2-F-008`, `TF2-F-009`, `TF2-F-011`) |
| Monolithic i18n catalog | `locale-catalog.ts` (**5,732 LOC / 477 KB**, 2,843 keys × 2) | Eagerly parsed on every route; encourages developers to bypass it with inline `tr ? ... : ...` ternaries (`TF2-F-022`) |

### Divergence Proof Across the 3 AI Review Implementations
Inspecting all three adapters side-by-side exposes why duplication is actively causing defects:
1. **Batch atomicity:** `staging-promotion.ts:1224-1255` correctly packs whole `rowBundles` so dependent ops never split across the 250-op limit, whereas `shared-terminology-review.ts:2204-2238` (used by Discover & Saved Lexicon) slices flat arrays by fixed stride 250 (`TF2-F-006`).
2. **Protected notation awareness:** `discover-ai-review.ts` and `saved-lexicon-review.ts` check `isExpressionProtected`, whereas `staging-ai-review.ts:636` hardcodes `hasProtectedExpressions: false` and `staging-promotion.ts:568` computes `hasProtectedExpression` and never reads it (`TF2-F-009`).
3. **Packet digest determinism:** `discover-ai-review.ts` hashes stable content, whereas `saved-lexicon-review.ts:699` and `staging-ai-review.ts:691` include `exportedAtIso` inside `packetDigest` (`TF2-F-011`).
4. **Canonical approval enforcement:** Discover/Lexicon route commits through `ChangeApprovalDialog`, whereas `StagingPromotionAndAiPanel.tsx:1046-1058` omits `confirmBatchApproval` and lets `executeStagingPromotionPlan` auto-call `approveChange(proposal)` (`TF2-F-008`).

---

## 2. Five-Store IndexedDB Architecture & Data Integrity Audit (Including `SUG-02`)

TermForge separates canonical truth from preparatory/derived state across **5 Dexie IndexedDB databases**:

| Database | Adapter Module | Default Mode | Multi-Tab Sync | Transactional Read Safety | Key Integrity Findings (`CONFIRMED-SOURCE`) |
|---|---|---|---|---|---|
| `termforge-library-v1` | `dexie-library.ts` | Durable (canonical) | **NONE** (missing `BroadcastChannel`) | Single `rw` tx on write, but double full-DB read + double Zod parse | Stale other tabs after commits; high read overhead (`TF2-F-014`) |
| `termforge-phrasebank-v1` | Phrasebank storage | Durable (separate) | Separate | Scoped | Correctly isolated from canonical Lexicon (preserves `REJ-04`) |
| `termforge-derived-semantic-v1` | `derived-semantic-index.ts` | Opt-in derived cache | Generation-bound | Scoped | Clean derived-cache boundary; invalidates on model/content change |
| `termforge-review-inbox-v1` | `review-inbox-store.ts` | Opt-in durable | `BroadcastChannel` | **BROKEN** (3 separate implicit reads at `1229-1303`) | Cross-tab torn read + unguarded purge; React stale closures (`TF2-F-010`) |
| `termforge-staging-v1` | `staging-collections-store.ts` (**`SUG-02`**, 2,834 LOC) | RAM-only default + Opt-in durable | `BroadcastChannel('termforge-staging-sync-v1')` | **BROKEN** (3 separate implicit reads in `readAll()`) | Torn-read false corruption purge; `O(N_total)` full-table rewrite on every row edit; quota ignores `promotionReceipts` (`TF2-F-013`) |

### 2.1 Deep Architectural Evaluation of `SUG-02` (`src/adapters/storage/staging-collections-store.ts`)

Per `RESEARCH-ASSIGNMENT.md` §6, we audited `staging-collections-store.ts` directly against `G04-STAGING-STORAGE-CONTRACT.md`:
- **What `SUG-02` already implements well (`CONFIRMED-SOURCE`):**
  1. True `ram-only` default via `InMemoryStagingCollectionsStore` (zero durable IndexedDB rows written until explicit opt-in — also exercised by `tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts:108-133`).
  2. Strict recursive forbidden-key rejection (`apiKey`, `authorization`, `token`, `cookie`, `secret`, `password`, `rawFileText`, `rawBytes`, `rawText`, `prompt`, `rawResponse`, `rawResponseJson`, `manuscriptText`, `sourceText`, `embedding`, `vector`, `vectors`) on both write and read.
  3. Exact non-truncating field length bounds (`8,192` chars/field, `1,024` chars/note → `OVERSIZED_VALUE`) and non-evicting quota caps (`20` collections, `2,000` rows/collection, `5,000` aggregate rows, `16 MiB` → `QUOTA_EXCEEDED`).
  4. `storeEpoch` + `expectedCollectionRevision` CAS concurrency checks and `BroadcastChannel('termforge-staging-sync-v1')` sync without resurrection.
- **Confirmed Defects Requiring Targeted In-Place Hardening (`TF2-F-013`):**
  1. **Torn-read corruption hazard:** `readAll()` fetches `meta`, `collections`, and `rows` in three separate implicit transactions. If Tab A is mid-save (`saveCollection`), Tab B can read an inconsistent cross-table slice, fail strict consistency validation, and invoke the corruption purge against a live collection!
  2. **Severe write amplification (`O(N_total)`):** `saveCollection()` reads ALL rows across ALL collections on every single working-field edit or row decision, deletes all rows for the collection, and bulk-adds them all back. At 5,000 rows (~12–16 MiB), single-row edits trigger multi-megabyte full-store serialization churn.
  3. **Quota accounting leak:** Serialized `promotionReceipts` are omitted from the 16 MiB aggregate byte calculation.
- **Verdict on `SUG-02`:** **`EXISTING` — DO NOT RECREATE.** Recreating the file from scratch would risk regressing forbidden-key sanitization, CAS, and BroadcastChannel semantics. Fix the 3 concrete defects in-place inside `DexieStagingCollectionsStore`.

### 2.2 Cross-Store Consistency & Crash-Recovery Analysis (Canonical ↔ Staging ↔ Inbox)
Because IndexedDB does not support distributed two-phase commit across separate databases (`termforge-library-v1` vs `termforge-staging-v1` vs `termforge-review-inbox-v1`), TermForge rightly rejects cross-store atomicity claims and relies on **idempotent audit-based receipt recovery**.

However, our source audit uncovered **two places where that crash-recovery contract breaks in practice**:
1. **Staging post-crash reload dead-end (`TF2-F-007`):** Because `reconcileStagingPromotionWithCanonicalSnapshot` only checks batches present in the *current* `promotionPlan.batches`, and rebuilding `promotionPlan` after a canonical commit (`Rev R -> R+1`) marks all rows `isDecisionStale = true` and excludes them from `batches`, an interrupted staging receipt **cannot be recovered after reload**!
2. **Shared Review Inbox vacuous confirmation (`TF2-F-010`):** `review-inbox.ts:759-771` evaluates `opIds.every(...)` without checking `opIds.length > 0`, treating empty operation arrays as canonically confirmed, while repeat metadata edits collide on deterministic `opId = op-meta-${conceptId}-${targetId}` (`TF2-F-006`).

---

## 3. Performance & Scalability Analysis (`CONFIRMED-SOURCE`)

| Hot Path / Module | Algorithmic / Runtime Bottleneck | Measured / Theoretical Impact at Scale (2,000 staged rows × 5,000 lexicon terms) | Remediation |
|---|---|---|---|
| `StagingCollectionsWorkspace.tsx:2667` (`SUG-01`) | `JSON.stringify(row.originalValues) !== JSON.stringify(row.workingValues)` called per row inside React render | 2,000–4,000 JSON serializations on every keystroke/filter interaction | Precompute `isWorkingModified: boolean` on row mutation (`TF2-F-020`) |
| `ExportWorkspace.tsx:259-275` | Eagerly mounts all 4 panels (6,000+ LOC combined) hidden via `display:none` | Unnecessary IDB hydration, reconciliation memos, and DOM nodes on `/exchange` load | Conditional mount on active tab + lightweight state lift (`TF2-F-020`) |
| `staging-collections-store.ts` (`SUG-02`) | `saveCollection()` reads all rows across all collections & deletes/rewrites all rows on every edit | `O(N_total)` IDB I/O per single-cell edit (~50–250ms UI stall at 5,000 rows) | Incremental `patchStagedRows` inside 1 Dexie `rw` tx (`TF2-F-013`) |
| `dexie-library.ts:456-568, 601` | Double full-DB read + double full Zod parse on `snapshot()` & `applyChange()` | 2× CPU & GC pressure on every canonical commit/read | Revision-keyed validated snapshot cache + incremental writes (`TF2-F-014`) |
| `duplicate-policy.ts:208-224` | Rebuilds normalized expression lookup Maps per candidate call | `O(G * E)` — 2,000 × 5,000 = 10M iterations during staging/cart preflight | Build `DuplicatePreflightIndex` once per snapshot (`O(G + E)`) (`TF2-F-014`) |
| `scientific-candidates.ts:468` | Linear backward token scan per parenthetical acronym | `O(A * T)` on long manuscripts | Cap backward scan window to 12 tokens (`O(A)`) (`TF2-F-016`) |
| `transformers-embeddinggemma2.ts` | `wasm.proxy = false`, `numThreads = 1` on main UI thread | Main-thread UI freezes during local WASM embedding batches | Dedicated Web Worker + chunked yielding (`TF2-N-005`) |
| `locale-catalog.ts` | Single 477 KB (5,732-LOC) eager JS module imported across app shell | Adds ~477 KB raw JS parse cost to initial route load | Route-split JSON/TS lazy message namespaces (`TF2-I-002`) |

---

## 4. Security, Privacy & Consent Boundary Audit (`CONFIRMED-SOURCE`)

### 4.1 What TermForge Gets Right (Preserve Strictly)
- **Local-first default:** Zero external network calls unless the user explicitly invokes an AI action with visible payload inspection.
- **No silent credential persistence:** SIWC OAuth tokens remain in Next.js server RAM only (never written to IndexedDB, localStorage, or Git).
- **Strict loopback isolation:** Local model directory bridge (`/api/local-model/*`) and SIWC OAuth enforce loopback origin checks and cannot be activated from hosted Google AI Studio.
- **Recursive forbidden-key firewall:** `staging-collections-store.ts` and `review-inbox-store.ts` reject credential/raw-text/prompt/embedding keys recursively on both read and write.
- **CSV formula injection detection:** `detectFormulaTrigger` flags spreadsheet formula-leading characters (`=`, `+`, `-`, `@`, `\t`, `\r`).

### 4.2 Confirmed Security, Consent & Trust Gaps Requiring Remediation

| Security / Consent Surface | Defect Reference | Exact Vulnerability / Boundary Drift | Risk Level |
|---|---|---|---|
| **Consented Model Binding (SIWC)** | `TF2-F-003` | `/api/ai-review/chatgpt` ignores `parsed.data.modelId` (uses mutable `siwcSession.selectedModelId`); `/api/ai-auth/chatgpt/test` mutates `selectedModelId` without bumping `credentialEpoch`; `/api/writing-qa/advisory` accepts any catalog model | **HIGH** — breaks exact user-consented model & billing/allowance transparency |
| **OAuth State DoS / Lockout** | `TF2-F-001` | Abandoned `pendingAuthorization` blocks `/api/ai-auth/chatgpt/start` with 409 indefinitely until 8h session TTL expires | **HIGH** — local self-DoS with no recovery control |
| **Canonical Promotion Approval & Backup Proof** | `TF2-F-008` | `StagingPromotionAndAiPanel` skips `confirmBatchApproval` (triggering auto-`approveChange` fallback) and treats an unverified checkbox as backup proof | **HIGH** — weakens TermForge's foundational human-approval & rollback-proof contract |
| **Silent Truncation Acceptance (Gemini)** | `TF2-F-004` | Ignores `finishReason: 'MAX_TOKENS' | 'SAFETY'` and returns HTTP 200 with partial salvaged JSON | **HIGH** — silent data corruption of AI review outputs |
| **Placeholder Key False Positive** | `TF2-F-012` | `GEMINI_API_KEY=MY_GEMINI_API_KEY` reports `configured: true` in `/api/ai-review/status` | **MEDIUM** — misleads users and triggers avoidable failed external requests |
| **Sandboxed Iframe Dialog Bypass** | `TF2-F-019` | 6 `window.confirm()` calls silently return `false` in sandboxed iframes | **MEDIUM** — breaks destructive/reset confirmation flows |
| **CSV Formula Neutralization on Future G4 Intake** | `TF2-F-024` | Currently mitigated only by `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`; any future G4 unlock must sanitize exports and quarantine suspicious cells | **MEDIUM (Pre-G4 Prerequisite)** |

---

## 5. Test-Suite Quality & Oracle Forensics (`CONFIRMED-SOURCE`)

TermForge has a substantial test suite (**205 files, 49,361 LOC, ~731 cases**: 135 unit, 58 E2E, 8 browser, 1 qualification, 3 fixtures). However, auditing why 24 source-confirmed defects survived a ~731-test suite reveals **5 systemic test-oracle blind spots**:

1. **Happy-path single-batch bias in G05 tests:** Staging promotion tests exercise 1-batch promotions or pass mocked `confirmBatchApproval` in unit tests, missing (a) the UI call site omitting `confirmBatchApproval`, (b) the `isDecisionStale` cascade on remaining rows after Batch 1 commits, and (c) post-reload crash recovery where `buildStagingPromotionPlan` rebuilds an empty batch list (`TF2-F-007`, `TF2-F-008`).
2. **AI rejection tested only on empty working fields:** Tests verify accepting 3 of 5 AI proposals on *missing* fields, never testing **rejecting an AI audit proposal on a row that ALREADY has a Layer 2 working value** (`TF2-F-008` — where `return null` silently erases the user's data).
3. **Single-collection staging E2E:** `tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts` creates only one collection (`G04 Live Reconciliation Batch`), never switching between two collections with overlapping row IDs while RAM AI proposals are loaded (`TF2-F-009`).
4. **Mocked transport optimism:** Provider tests return clean `200 OK` complete JSON/SSE payloads; they never simulate Gemini `finishReason: 'MAX_TOKENS'` mid-JSON (`TF2-F-004`), OpenAI `output[0].type === 'reasoning'` (`TF2-F-005`), or an abandoned OAuth `start` followed by retry after `AUTH_ATTEMPT_TTL_MS` (`TF2-F-001`).
5. **Domain-fixture echo chamber:** Candidate quality tests overwhelmingly use periodontology/dentistry fixtures (`Clinical attachment loss`, `Supracrestal tissue attachment`, `TNF-α`), masking both the hardcoded periodontology affix boost and the false demotion of universal symbols `pH`, `pKa`, and `kDa` (`TF2-F-015`, `TF2-F-016`).

---

*Next report:* [05 — Scientific Language, NLP, Academic Quality, and AI Effectiveness](./05-scientific-language-nlp-and-ai-quality.md)
