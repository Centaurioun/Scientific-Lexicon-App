# 02 — Defects, Root Causes, and Concrete Remediation (`TF-RESEARCH-02`)

- **Assignment ID:** `TF-RESEARCH-02`
- **Audit Date:** `2026-12-08`
- **Scope:** Independently discovered, source-verified defects (`TF2-F-001` through `TF2-F-024`) spanning provider connectivity (SIWC/API), shared terminology review, G04/G05 staging & promotion, Review Inbox, storage adapters (`SUG-02`), staging workspace (`SUG-01`), NLP/scientific notation, i18n, and UX/iframe safety.
- **Boundary Notice:** Every conceptual code snippet or diff below is **`CONCEPTUAL-PROPOSAL` (proposed / NOT executed)** — zero workspace code was altered during this audit.

---

## 1. Master Defect Severity Matrix

| ID | Severity | Subsystem | Evidence Class | Short Summary |
|---|---|---|---|---|
| **TF2-F-001** | **CRITICAL / HIGH** | SIWC OAuth | `CONFIRMED-SOURCE` | Pending OAuth attempt deadlocks `/api/ai-auth/chatgpt/start` (409) for up to 8h with no expiry check or UI cancel |
| **TF2-F-002** | **HIGH** | Settings / OAuth UX | `CONFIRMED-SOURCE` | `/auth/callback` redirects to `/settings?chatgpt=...`, but `SettingsWorkspace` opens `general` tab where feedback card is unmounted |
| **TF2-F-003** | **HIGH** | SIWC Security / Consent | `CONFIRMED-SOURCE` | Consented model drift: ChatGPT plan ignores `parsed.data.modelId`; `/test` mutates `selectedModelId` without bumping `credentialEpoch`; Writing QA allows arbitrary catalog model |
| **TF2-F-004** | **HIGH** | AI Transport (Gemini) | `CONFIRMED-SOURCE` | Silent partial-JSON salvage on Gemini `MAX_TOKENS`/`SAFETY` truncation returns HTTP 200 with silently dropped groups |
| **TF2-F-005** | **HIGH** | AI Transport (OpenAI/Claude/SIWC) | `CONFIRMED-SOURCE` | 30s timeout asymmetry for OpenAI API/Claude, fragile `output[0].content[0].text` extraction on reasoning blocks, SIWC missing structured JSON format |
| **TF2-F-006** | **HIGH** | Shared Review Planner | `CONFIRMED-SOURCE` | Multi-batch 250-op stride splits `createConcept` from secondary `addExpression`; deterministic `opId` collides on repeat metadata edits |
| **TF2-F-007** | **HIGH** | Staging G04/G05 (`SUG-01`) | `CONFIRMED-SOURCE` | Global `libraryRevision` cascade marks all remaining staged rows stale after Batch 1 commits — breaking partial promotion AND crash receipt recovery |
| **TF2-F-008** | **HIGH** | Staging G05 Promotion | `CONFIRMED-SOURCE` | Rejecting/deferring an AI proposal wipes out user's Layer 2 working field (`return null`); `StagingPromotionAndAiPanel` bypasses per-batch approval & uses unchecked self-attestation backup checkbox |
| **TF2-F-009** | **MEDIUM-HIGH** | Staging G04/G05 | `CONFIRMED-SOURCE` | Target identity mismatch (`collectionId::rowId` vs raw `rowId`), RAM AI state leaks across collections (`SUG-01`), dropped staging fields (`notes`, `sourceReference`, `'shared'` lang), unused `hasProtectedExpression` |
| **TF2-F-010** | **HIGH** | Review Inbox & Storage | `CONFIRMED-SOURCE` | Cross-objective receipt overwrite, empty audit treated as confirmed, stale React closures (`[]` deps), `updateEvaluation` state desync, non-transactional 3-table read in `review-inbox-store.ts` |
| **TF2-F-011** | **MEDIUM-HIGH** | Discover & Saved Lexicon AI | `CONFIRMED-SOURCE` | `unknownCount` double-counted in `failedCount`; packets 2..N drop lexicon context; Saved Lexicon AI blind to sibling concepts; `exportedAtIso` breaks `packetDigest` determinism; single >256 KiB concept skips cap |
| **TF2-F-012** | **MEDIUM** | AI Status & Badges | `CONFIRMED-SOURCE` | Placeholder `MY_GEMINI_API_KEY` reports `configured: true`; `describeProviderConnectionBadge` claims ready without caller auth/model check; `refreshModels()` omits status sync |
| **TF2-F-013** | **HIGH** | Staging Storage (`SUG-02`) | `CONFIRMED-SOURCE` | Non-transactional 3-table `readAll()` risks false cross-tab corruption purge; `saveCollection()` rewrites all rows across all collections (`O(N_total)`); quota ignores `promotionReceipts` bytes |
| **TF2-F-014** | **MEDIUM** | Canonical Storage & Backup | `CONFIRMED-SOURCE` | `dexie-library.ts` double full-DB read + double Zod parse per `snapshot()`/`apply()`, zero cross-tab `BroadcastChannel`; `backup.ts` pretty-print JSON adds 30–40% bloat; `duplicate-policy.ts` `O(G*E)` map rebuilds |
| **TF2-F-015** | **HIGH** | Scientific Notation & NLP | `CONFIRMED-SOURCE` | `candidate-quality.ts:558-563` demotes `pH`, `pKa`, `kDa` as noise; `verifyProtectedScientificNotation` guards only 4 hardcoded pairs (misses `pH/PH`, `mM/MM`, partial Greek loss, charge states, Turkish `I/ı`) |
| **TF2-F-016** | **MEDIUM-HIGH** | Scientific NLP Bias & Turkish | `CONFIRMED-SOURCE` | Hardcoded periodontology/dentistry domain overfitting (`candidate-quality.ts:214-225`, `ExtractionWorkspace.tsx:199`); `.toLowerCase()` breaks Turkish `İçin` stopwords; acronym regex misses `ÇĞİÖŞÜ`/`ΔΩ`; `O(A*T)` acronym scan |
| **TF2-F-017** | **MEDIUM-HIGH** | Staging G05 Provenance | `CONFIRMED-SOURCE` | Metadata-only promotions (`updateConceptMetadata`) emit zero provenance (`evidenceIds: []`), and AI-accepted fields erase AI provenance (recorded solely as `staged-import`) |
| **TF2-F-018** | **MEDIUM** | Writing QA & IMRaD | `CONFIRMED-SOURCE` | Whole-manuscript Markdown IMRaD auto-segmentation still unimplemented (`F-06` still open); stale disclosure in `writing-qa-engine.ts:55` falsely claims Turkish morphology is deferred to WP07 |
| **TF2-F-019** | **MEDIUM** | Iframe & Accessibility Safety | `CONFIRMED-SOURCE` | 6 `window.confirm(...)` calls across `WritingQaWorkspace`, `PhrasebankWorkspacePanels`, `TurkishWorkspace` break inside sandboxed iframes |
| **TF2-F-020** | **MEDIUM** | Performance / Rendering | `CONFIRMED-SOURCE` | `ExportWorkspace` eagerly mounts all hidden tabs (`display:none`); `StagingCollectionsWorkspace` runs `JSON.stringify` per row in render loop; EmbeddingGemma 2 runs single-threaded on main thread (`wasm.proxy = false`) |
| **TF2-F-021** | **MEDIUM** | UX / Production Hygiene | `CONFIRMED-SOURCE` | 52 lines of internal engineering jargon (`G04`, `G05`, `WP03`, `G4 Not Ready`, `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false`) & synthetic test buttons exposed in production UI |
| **TF2-F-022** | **MEDIUM** | i18n & Localization | `CONFIRMED-SOURCE` | 3 competing i18n systems (`locale-catalog.ts` 477 KB, inline `tr ? ... : ...`, local `COPY`), hardcoded English checkboxes in `WritingQaWorkspace.tsx:45-69`, brittle Turkish error-string matching in `TurkishWorkspace.tsx` |
| **TF2-F-023** | **MEDIUM** | Determinism Regression | `CONFIRMED-SOURCE` | `.localeCompare()` regressed into 4 modules (`discover-ai-review.ts`, `enrichment-controller.ts`, `StagingCollectionsWorkspace.tsx`, `CurationPanel.tsx`) |
| **TF2-F-024** | **MEDIUM** | Real-User Intake & Turkish Silo | `CONFIRMED-SOURCE` / `INTENTIONAL-RESTRICTION` | DOCX throws `RangeError` & PDF unsupported; real user CSV/TSV uploads fail closed via SHA-256 allowlist; `/turkish` has zero path to stage/promote discovered terms |

---

## 2. Deep-Dive Defect Analysis & Concrete Remediation

### TF2-F-001 — SIWC OAuth Pending-Attempt Deadlock (409 for up to 8 Hours)
- **Severity:** High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/app/api/ai-auth/chatgpt/start/route.ts:55`, `src/server/siwc/siwc-session-store.ts`, `src/features/settings/LocalChatgptConnectionCard.tsx:241`
- **Code Path & Root Cause:**
  1. When a user clicks "Sign in with ChatGPT", `/api/ai-auth/chatgpt/start` writes `session.pendingAuthorization` (with an intended `AUTH_ATTEMPT_TTL_MS = 10 min`) and redirects to OpenAI auth.
  2. If the user closes the tab, hits Back, or cancels externally before `/auth/callback` runs, `session.pendingAuthorization` stays non-null in RAM.
  3. On retry, `start/route.ts:55` checks `if (session.pendingAuthorization)` and returns HTTP `409 SIGN_IN_ALREADY_IN_PROGRESS` **without checking whether `createdAtMs + AUTH_ATTEMPT_TTL_MS` has elapsed** and without providing a `forceRestart` / cancel route.
  4. Worse, `LocalChatgptConnectionCard.tsx:241` renders the **Disconnect / Cancel** button ONLY when `status.connected === true` — leaving the user locked out until the 8-hour idle session TTL expires or they manually restart the local dev server.
- **Test-Oracle Blind Spot:** `tests/unit/siwc-runtime.test.ts` tests concurrent callbacks and token refresh races, but never tests an abandoned `start` followed by a retry after `AUTH_ATTEMPT_TTL_MS` or a UI cancel action.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. In `start/route.ts`, auto-clear expired `pendingAuthorization` (`Date.now() > pending.expiresAtMs`) and accept `{ supersedePending: true }` (incrementing `authorizationAttemptGeneration` so any late callback from the abandoned tab is rejected).
  2. Add `POST /api/ai-auth/chatgpt/cancel-pending` and show a "Cancel pending sign-in" button in `LocalChatgptConnectionCard.tsx` whenever `pendingAuthorization` is active.

```ts
// CONCEPTUAL-PROPOSAL (proposed / NOT executed) — src/app/api/ai-auth/chatgpt/start/route.ts
if (session.pendingAuthorization) {
  const isExpired = Date.now() >= session.pendingAuthorization.expiresAtMs;
  if (!isExpired && !parsedBody.supersedePending) {
    return NextResponse.json(
      { ok: false, errorCode: 'SIGN_IN_ALREADY_IN_PROGRESS', retryAfterMs: session.pendingAuthorization.expiresAtMs - Date.now() },
      { status: 409 },
    );
  }
  session.pendingAuthorization = null;
  session.authorizationAttemptGeneration += 1;
}
```

---

### TF2-F-002 — Post-OAuth Callback Lands on Unmounted Settings Tab
- **Severity:** High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/app/auth/callback/route.ts:9`, `src/features/settings/SettingsWorkspace.tsx:26`, `src/features/settings/LocalChatgptConnectionCard.tsx:73`
- **Root Cause:** `/auth/callback` redirects to `/settings?chatgpt=connected` (or `permission-needed`, `cancelled`, `failed`). However, `SettingsWorkspace.tsx:26` initializes `const [section, setSection] = useState<SettingsSection>('general')` and never reads `window.location.search` / `useSearchParams()`. Because `LocalChatgptConnectionCard` only mounts when `section === 'ai'`, its query-parameter listener at line `73` never executes on callback arrival — leaving users staring at the General Language tab with zero confirmation or error feedback!
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Read `?chatgpt=` or `?section=ai` in `SettingsWorkspace.tsx` (or redirect to `/settings?section=ai&chatgpt=...`) to initialize `section = 'ai'` immediately on mount and clear the query parameter after displaying the toast/banner.

---

### TF2-F-003 — SIWC Consented Model Drift & Missing Model Binding Across Routes
- **Severity:** High (Security & Consent Integrity) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/ai-provider-transport.ts:586-596`, `src/app/api/ai-review/chatgpt/route.ts:200-205`, `src/app/api/ai-auth/chatgpt/test/route.ts:57`, `src/app/api/writing-qa/advisory/route.ts:106,126`
- **Root Cause:**
  1. In ChatGPT plan mode, `ai-review/chatgpt/route.ts:200-205` ignores `parsed.data.modelId` and dispatches `siwcSession.selectedModelId` instead.
  2. `POST /api/ai-auth/chatgpt/test` (`line 57`) mutates `siwcSession.selectedModelId` **without incrementing `siwcSession.credentialEpoch`**.
  3. Consequently, a user who inspected an outbound consent packet bound to Model A in Tab 1 can have their request silently executed against Model B if `/test` or `/select-model` ran in Tab 2, with zero `CONSENT_CONNECTION_STALE` (409) rejection.
  4. In `writing-qa/advisory/route.ts:106,126`, any model in the account catalog is accepted as long as *any* `selectedModelId` is set, breaking parity with the strict selected-model guard.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. Require `parsed.data.modelId === siwcSession.selectedModelId` (return `409 CONSENT_MODEL_MISMATCH` otherwise) on BOTH `/api/ai-review/chatgpt` and `/api/writing-qa/advisory`.
  2. Never mutate `selectedModelId` as a side effect of `/api/ai-auth/chatgpt/test`, and increment `credentialEpoch` (or bind `selectedModelId` explicitly into `expectedIdentity`) whenever `selectedModelId` changes.

---

### TF2-F-004 — Silent Partial-JSON Salvage on Gemini Truncation (HTTP 200 Data Loss)
- **Severity:** High (Data & Scientific Integrity) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/ai-provider-transport.ts:932-990, 1077-1103`
- **Root Cause:** When Gemini hits `MAX_TOKENS` or `SAFETY` mid-JSON, `ai-provider-transport.ts` never checks `candidates[0].finishReason`. Instead, its JSON extractor (`lines 932-990`) scans for the largest balanced `{...}` / `[...]` substring and silently salvages a truncated subset of candidate groups, returning HTTP `200 OK`. This directly contradicts `siwc-runtime.ts:773-786`, which fails closed on incomplete responses, and directly explains how large Discover packets can silently lose trailing terms without triggering failed/retry status.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Check `candidates[0].finishReason === 'STOP'` before parsing JSON. Any other `finishReason` (`MAX_TOKENS`, `SAFETY`, `RECITATION`, `OTHER`) must fail closed with structured error code `UPSTREAM_TRUNCATED_RESPONSE` (502), allowing the queue controller to split/retry smaller packets rather than accepting partial data.

---

### TF2-F-005 — Provider Timeout & Output-Extraction Asymmetries (Root Cause of Live Discover Failures)
- **Severity:** High | **Evidence:** `CONFIRMED-SOURCE` (+ `HISTORICAL-REPORT` P0 live failure context)
- **Locations:** `src/application/ai-provider-transport.ts:49, 1144-1148`, `src/app/api/ai-review/{chatgpt,claude,gemini}/route.ts`, `src/server/siwc/siwc-runtime.ts:24, 618-623, 1001-1022`
- **Root Cause:**
  1. **Timeout mismatch:** OpenAI API-key and Claude routes inherit `DEFAULT_AI_TIMEOUT_MS = 30_000` (30s), while Gemini uses 90s and SIWC uses 180s (with 190s client timeout). Reasoning models easily exceed 30s on 20-group structured review packets.
  2. **Fragile OpenAI Responses extraction (`ai-provider-transport.ts:1144-1148`):** Reads `output[0].content[0].text` directly. On reasoning models (`o3`/`gpt-5`/`gpt-6` series), `output[0]` is a `{ type: 'reasoning' }` block with no `content[0].text`, causing a false parse failure while the actual JSON sits in `output[1]`.
  3. **SIWC missing structured JSON format & fragile fence extraction (`siwc-runtime.ts:618-623, 1001-1022`):** Sends `store: false, stream: true` without `text: { format: { type: 'json_object' } }` (or strict JSON schema) and rejects any response containing prose around a fenced JSON block with `502 MALFORMED_MODEL_JSON`.
  4. **P0 live Discover timeout re-evaluation:** While G01 capped external packets at 20 groups (fixing the P0 120-group mismatch), each 20-group packet STILL attaches up to 120 Lexicon concepts (`discover-ai-review.ts:875-877`), inflating prompt token count and time-to-first-token unnecessarily (see `TF2-F-011` and Report 05).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. Separate **connect/TTFB deadline** (e.g., 25s) from **streaming/total completion deadline** (e.g., 120s) consistently across all providers.
  2. Extract text across all `output.filter(o => o.type === 'message')` entries (or `output_text`) rather than `output[0]`.
  3. Request `text: { format: { type: 'json_object' } }` on SIWC Responses calls (when supported by the model) while preserving strict terminal `response.completed` verification.

---

### TF2-F-006 — Shared Review Multi-Batch Atomicity Split & Deterministic `opId` Collision
- **Severity:** High (Data Integrity) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/shared-terminology-review.ts:1541-1547, 1738, 1881, 2021, 2204-2238`, `src/application/review-inbox.ts:607-608`
- **Root Cause:**
  1. **Cross-batch concept split:** `maybeAdvanceBatchWindow` checks remaining capacity but never flushes/pads `allOpRecords`. At the end, `allOpRecords` is sliced by fixed stride `i += MAX_CURATION_CART_OPS` (250). When a new concept emits `createConcept` at index `249` and its secondary `addExpression` (TR translation or abbreviation) lands at index `250`, Batch 1 creates an incomplete concept and Batch 2 fails or commits separately — violating atomic concept creation (by contrast, `staging-promotion.ts:1224-1255` correctly groups whole `rowBundles`).
  2. **Deterministic `opId` collision on repeat enrichment:** Metadata updates construct `opId = op-meta-${conceptId}-${targetId}`. If a researcher enriches Concept X's `subjectField` in Review Session 1 and later enriches Concept X's `definition` in Review Session 2, the identical `opId` causes `filterUncommittedSharedReviewBatches` (`review-inbox.ts:607-608`) to think the new edit was already committed in `snapshot.audit` and **silently drop it**!
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. Pack operations by whole `targetOpBundle` (exact same flush-before-overflow algorithm as `staging-promotion.ts:1236-1244`).
  2. Hash the canonical serialized operation payload (`sha256(conceptId + expectedRevision + opContentDigest)`) into `opId` so identical replays stay idempotent while distinct subsequent edits always produce distinct `opId`s.

---

### TF2-F-007 — Global `libraryRevision` Stale-Decision Cascade & Broken G05 Crash Receipt Recovery
- **Severity:** High (Workflow & Crash-Recovery Failure) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/staging-reconciliation.ts:820-825`, `src/application/staging-promotion.ts:1308-1379, 1424-1438, 1449-1598`
- **Root Cause:**
  1. Every staged row's reconciliation decision binds to the **global** `snapshot.libraryRevision` (`staging-reconciliation.ts:820-825`).
  2. **Multi-batch / partial-promotion failure:** When Batch 1 promotes 100 rows from a 500-row collection, `snapshot.libraryRevision` increments from `R` to `R+1`. Immediately, the remaining 400 carefully reviewed rows flip to `isDecisionStale = true` — even though their canonical targets were completely untouched!
  3. **Crash-recovery dead-end (directly re-evaluating the G05 closure subject in `RESEARCH-ASSIGNMENT.md` §3.2):** Suppose Batch 1 commits to `termforge-library-v1` (`Rev R -> R+1`), and the tab crashes *before* saving the staging receipt in `termforge-staging-v1`. When the user reloads:
     - `buildStagingPromotionPlan` reconciles against `Rev R+1`.
     - Every row in Batch 1 now triggers `isDecisionStale = true` (`libraryRevision` changed) AND classifies as `exact-potential-overlap`.
     - `projectRowToFiveLayerInspector` (`staging-promotion.ts:371-375`) marks every stale row `readiness = 'excluded'`.
     - Therefore `promotionPlan.batches` is **empty**, and `reconcileStagingPromotionWithCanonicalSnapshot` (`lines 1330-1372`) never sees Batch 1's `batchId` or `opIds` — **making automatic crash receipt recovery unreachable after a reload!**
  4. Furthermore, if Batch 1 commits AND persists its receipt (`collectionRevision` increments `C -> C+1`) and Batch 2 fails, re-running the held `plan` fails immediately at `staging-promotion.ts:1426` (`stale-blocked` because `workingCollection.collectionRevision !== plan.collectionRevision`).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. **Per-target freshness:** Bind row decision freshness to `(targetConceptId, targetConcept.revision, rowWorkingDigest, libraryGeneration)` for `enrich`/`skip` decisions, and to `(libraryGeneration, duplicateKeyMatchSetDigest)` for `create` decisions — never global `libraryRevision`.
  2. **Direct audit-to-row recovery independent of `promotionPlan.batches`:** Recover interrupted receipts by scanning `snapshot.audit` / `snapshot.batches` for deterministic `stg-c-${sha256(collectionId:rowId)}` and `externalRef.rowId` provenance records directly against unreceipted collection rows, rather than relying on the rebuilt plan still containing those rows.

---

### TF2-F-008 — G05 Selective Promotion Defects: AI Rejection Wipes Working Values, Missing Per-Batch Approval, and Unverified Backup Proof
- **Severity:** High (Data Loss & Governance Bypass) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/staging-promotion.ts:247-267, 517, 1282-1283, 1526-1528`, `src/features/exchange/StagingPromotionAndAiPanel.tsx:154, 980, 1046-1058, 1763-1789`
- **Root Cause (Three Compounding Defects Verified Directly in G05 Closure Areas):**
  1. **AI Rejection Wipes User's Working Value (`staging-promotion.ts:248-250`):**
     ```ts
     if (fp.humanDecision === 'reject' || fp.humanDecision === 'defer') {
       return null; // BUG: erases Layer 2 row.workingValues!
     }
     ```
     If a row has an imported working value `"Klinik ataşman kaybı"` and the user rejects an AI audit suggestion, `resolveHumanSelectedFieldValue` returns `null` instead of falling back to `workingClean` — silently omitting the user's own imported field from promotion (or excluding a `ready-create` row entirely if its only expression was rejected!).
  2. **Per-Batch Canonical Approval Bypassed (`StagingPromotionAndAiPanel.tsx:1046-1058`, `staging-promotion.ts:1526-1528`):** `StagingPromotionAndAiPanel.tsx` omits `confirmBatchApproval` when calling `executeStagingPromotionPlan`, causing line `1528` to fall back to automatic `approveChange(proposal)` for every batch. Meanwhile, the UI's single checkbox `confirmPromotionApproval` is a bare boolean unbound to `promotionPlan.planDigest` — if the collection or snapshot updates while checked, the checkbox remains ticked for a different plan.
  3. **Unchecked Self-Attestation Backup Proof (`StagingPromotionAndAiPanel.tsx:154, 1782-1789`):** `hasBackupProof` is merely a local checkbox (`"I have a current canonical backup / rollback plan"`), NOT a cryptographically verified current-revision backup digest receipt (unlike `BackupPanel.tsx`), and `executeStagingPromotionPlan` never even enforces `plan.backupProofAvailable === true`.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):**
  1. On `fp.humanDecision === 'reject' || fp.humanDecision === 'defer'`, fall back to `workingClean` (respecting `restrictByComplementarySelection`).
  2. Remove the silent `approveChange(proposal)` fallback in `executeStagingPromotionPlan` (make `confirmBatchApproval` mandatory) and bind UI approval strictly to `approvedPlanDigest === promotionPlan.planDigest`.
  3. Connect backup proof to the actual `lastExportedBackupReceipt` (`libraryGeneration`, `libraryRevision`, `sha256Digest`) managed in `Exchange`/`BackupPanel`, with an inline 1-click "Export Current Backup Now" button right inside the Promotion gate.

```ts
// CONCEPTUAL-PROPOSAL (proposed / NOT executed) — src/application/staging-promotion.ts
if (fp.humanDecision === 'reject' || fp.humanDecision === 'defer') {
  // Rejecting or deferring an AI proposal preserves the user's Layer 2 working value
  if (
    params.restrictByComplementarySelection &&
    !params.selectedComplementaryFields.includes(params.fieldKind)
  ) {
    return null;
  }
  return workingClean;
}
```

---

### TF2-F-009 — Staging Cross-Collection RAM Leak (`SUG-01`), Target Identity Mismatch, and Dropped Fields
- **Severity:** Medium-High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/features/exchange/StagingCollectionsWorkspace.tsx:524-560, 1839-1846` (`SUG-01`), `src/application/staging-reconciliation.ts:1286, 1361-1363`, `src/application/staging-ai-review.ts:636, 1293, 1300-1301`, `src/application/staging-promotion.ts:100-106, 502, 568, 697, 717, 1018-1030`
- **Root Cause:**
  1. **Cross-collection RAM AI state leak (`SUG-01`):** `ramEvaluationsByRowId` and `ramCoveredCoverageKeys` in `StagingCollectionsWorkspace.tsx` are flat Maps keyed only by raw `rowId` and are **not cleared or partitioned by `collectionId`** when switching or deleting collections. If two collections share deterministic row IDs (e.g., from the same fixture/source), Collection A's RAM AI proposals appear inside Collection B's 5-layer inspector!
  2. **G04 vs G05 Target Identity Mismatch:** `projectStagedRowToSharedReviewTarget` (`staging-reconciliation.ts:1286`) builds `targetId = "${collectionId}::${rowId}"` + `perRowDigest`, whereas `buildSharedReviewEvaluationsFromStagingReview` (`staging-ai-review.ts:1293`) emits raw `targetId = row.rowId` + `rowWorkingDigest`.
  3. **Dropped fields & dead protection flag:** `StagingFieldValues` stores 10 fields (`notes`, `sourceReference`, `expressionRole`, `languageTag` including `'shared'`), yet promotion transfers only 5 (`enExpression`, `trExpression`, `abbreviation`, `subjectField`, `definition`), never creates `{ kind: 'shared' }` expressions for international symbols (`p53`, `TNF-α`), leaves `hasProtectedExpression` (`staging-promotion.ts:568`) completely unread, and `resolve-conflict-prefer-staged` merely adds an `alternative` expression instead of resolving the conflict. Furthermore, `staging-ai-review.ts:636` hardcodes `hasProtectedExpressions: false` on every staged target.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Partition RAM AI evaluations by `collectionId::rowId` (clearing on collection delete), standardize a single canonical `makeStagingTargetId(collectionId, rowId)` helper shared by G04 & G05, carry `notes`/`sourceReference`/`'shared'` language through promotion, and enforce `hasProtectedExpression` checks before any conflict promotion.

---

### TF2-F-010 — Review Inbox State Desync, Cross-Objective Overwrite, and Non-Transactional Store Reads
- **Severity:** High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/review-inbox.ts:437-442, 759-771`, `src/features/review/ReviewInboxProvider.tsx:236-238, 331-360, 460-485`, `src/adapters/storage/review-inbox-store.ts:1229-1303`
- **Root Cause:**
  1. **Cross-objective receipt overwrite (`review-inbox.ts:437-442`):** Merges receipts using `|| r.updatedAtIso > existing.updatedAtIso` without partitioning by `reviewObjective`, letting a `fill-missing` receipt clobber an `audit-existing` receipt on the same target.
  2. **Empty audit treated as confirmed (`review-inbox.ts:759-771`):** When `opIds` is empty, `opIds.every(...)` vacuously returns `allBatchOpsConfirmed = true`, falsely marking uncommitted items as canonically confirmed.
  3. **React state & closure bugs (`ReviewInboxProvider.tsx`):** `persistIfOptedIn` captures `hydratedGeneration` with an empty `[]` dependency array (stale closure after library restore/generation change); `updateEvaluation` writes to IndexedDB without updating React state or `receiptsRef`; `hydrateForSnapshot` drops `reviewObjective` from its deduplication key.
  4. **Non-transactional 3-table read (`review-inbox-store.ts:1229-1303`):** Reads `meta`, `receipts`, and `decisions` in three separate implicit transactions followed by an unguarded corruption purge.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Key receipts by `(targetId, reviewObjective)`, require `opIds.length > 0` before setting `allBatchOpsConfirmed`, wrap `review-inbox-store.ts` multi-table reads inside a single `db.transaction('r', ...)` snapshot, and keep `receiptsRef` / React state / IDB synchronized through one reducer + ref-backed `hydratedGenerationRef`.

---

### TF2-F-011 — Discover & Saved Lexicon AI Packet, Context, and Coverage Defects
- **Severity:** Medium-High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/discover-ai-review.ts:875-877, 1073, 1261-1262, 1454`, `src/application/saved-lexicon-review.ts:650-699`
- **Root Cause:**
  1. **Double-counted failure metric (`discover-ai-review.ts:1261-1262`):** `computeAiReviewCoverageSummary` counts `unknownCount` inside `failedCount`, inflating failure totals and misleading users about uncertain vs. confirmed-failed packets.
  2. **Packets 2..N lose context (`discover-ai-review.ts:1073, 1454`):** `buildDiscoverAiReviewPacketPlan` and `mergeEvaluatedDiscoverAiReviews` drop `lexiconConcepts` / `contextRetrievalSummary` on packets after Packet 1, degrading AI consistency across multi-packet Discover runs.
  3. **Context window starvation + 10x lexicon bloat (`discover-ai-review.ts:875-877`):** Every candidate receives only `±50` characters around its *first* occurrence (often mid-word, insufficient to judge biomedical sense or domain), while Packet 1 attaches up to 120 full Lexicon concepts regardless of semantic/lexical relevance.
  4. **Saved Lexicon sibling blindness (`saved-lexicon-review.ts:650-696`):** Populates `lexiconConcepts` ONLY with the batch's own target concepts — blinding the AI to potential duplicate or homonym siblings already residing elsewhere in the Lexicon!
  5. **Non-deterministic `packetDigest` & 256 KiB cap bypass (`saved-lexicon-review.ts:674, 699`, `staging-ai-review.ts:691`):** Embedding `exportedAtIso` inside the hashed packet breaks deterministic digest caching/consent comparison; and in `saved-lexicon-review.ts:674`, when a single concept exceeds 256 KiB, the size-cap throw is skipped instead of failing closed.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Separate `failedCount` from `unknownCount`; use sentence-bounded snippets (`1–2` full sentences, up to 2–3 occurrences); retrieve top-K (e.g., 15–25) lexically/semantically relevant neighbor concepts per packet (including Saved Lexicon siblings); exclude `exportedAtIso` from `packetDigest`; fail closed on oversized single concepts.

---

### TF2-F-012 — Dishonest Provider Status & Readiness Badges
- **Severity:** Medium | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/app/api/ai-review/status/route.ts:29`, `src/application/ai-session-store.ts:146-154`, `src/features/settings/AiConnectionSettingsPanel.tsx:139-142`, `src/features/settings/LocalChatgptConnectionCard.tsx:101-121`
- **Root Cause:**
  1. `status/route.ts:29` checks only truthiness of `process.env.GEMINI_API_KEY`, returning `configured: true` even when `.env` contains the template placeholder `MY_GEMINI_API_KEY`.
  2. `describeProviderConnectionBadge` (`ai-session-store.ts:146-154`) sets `readyForDirectInvocation: true` without verifying whether `callerAccessToken` / `callerAuthOpen` is satisfied or whether `localChatgptSelectedModelId` is non-null.
  3. `LocalChatgptConnectionCard.tsx:101-121` (`refreshModels()`) updates local component state without invoking `refreshProviderStatus()`, leaving header/workspace badges stale until manual reload.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Reject placeholder sentinel values (`MY_GEMINI_API_KEY`, `YOUR_*`, `REPLACE_*`) in `status/route.ts`; compute `readyForDirectInvocation` from the full prerequisite tuple (configured + auth satisfied + model selected + scope valid); always call `refreshProviderStatus()` after model refresh/selection.

---

### TF2-F-013 — Staging Storage Adapter Concurrency & Write-Amplification Defects (`SUG-02`)
- **Severity:** High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/adapters/storage/staging-collections-store.ts` (`SUG-02`, 2,834 LOC)
- **Root Cause (Direct Evaluation of `SUG-02`):**
  1. **Non-transactional `readAll()` torn-read hazard:** Reads `meta`, `collections`, and `rows` in three separate implicit IndexedDB reads instead of a single `db.transaction('r', [meta, collections, rows], ...)`. Under multi-tab concurrent writes, Tab B can observe a newly written `collection` header paired with not-yet-written `rows` (or vice versa), triggering the strict validation/corruption purge erroneously!
  2. **`O(N_total)` write amplification in `saveCollection()`:** Every single working-value edit or single-row decision reads **every row across every collection** in `termforge-staging-v1`, deletes all rows for the collection, and re-inserts all rows — scaling poorly toward the 5,000-row / 16 MiB bound.
  3. **Quota omission:** Byte-budget accounting omits serialized `promotionReceipts` arrays, allowing collections with heavy promotion histories to silently exceed the nominal 16 MiB contract ceiling (`G04-STAGING-STORAGE-CONTRACT.md` §4).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Wrap `readAll()` in a single Dexie read-only transaction; add an incremental `patchStagedRows(collectionId, expectedRevision, rowPatches)` method that updates only changed row keys inside one `rw` transaction (keeping aggregate byte deltas tracked in `meta`); include `promotionReceipts` in quota calculation.

---

### TF2-F-014 — Canonical Storage Double-Parse Overhead, Missing Cross-Tab Sync, and Backup Bloat
- **Severity:** Medium | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/adapters/storage/dexie-library.ts:456-568, 601`, `src/domain/duplicate-policy.ts:208-224`, `src/domain/backup.ts:208`
- **Root Cause:**
  1. `dexie-library.ts` reads the entire database and runs full Zod schema validation **twice** during `snapshot()` and `applyChange()`, and lacks `BroadcastChannel` synchronization (unlike `staging-collections-store.ts` and `review-inbox-store.ts`), leaving open tabs on `/library` stale until manual reload.
  2. `evaluateCandidateDuplicatePreflight` (`duplicate-policy.ts:208-224`) rebuilds normalized expression lookup Maps on every single candidate call (`O(G * E)`), creating noticeable lag when checking 500–2,000 staged rows against a 5,000-term Lexicon.
  3. `backup.ts:208` serializes backups with `JSON.stringify(payload, null, 2)`, inflating large backup files by ~30–40% with whitespace.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Cache validated snapshots keyed by `(libraryGeneration, libraryRevision)` with `BroadcastChannel('termforge-library-sync-v1')` invalidation; hoist prebuilt `DuplicatePreflightIndex` outside candidate loops (`O(G + E)`); offer compact JSON serialization (preserving deterministic canonical key order & SHA-256 verification).

---

### TF2-F-015 — Scientific Notation Guard Gaps & Misclassification of `pH`, `pKa`, `kDa` as Noise
- **Severity:** High (Scientific Accuracy) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/candidate-quality.ts:558-563`, `src/application/shared-terminology-review.ts:76-206`
- **Root Cause:**
  1. **`pH`, `pKa`, `kDa` demoted as noise (`candidate-quality.ts:558-563`):** The short-token filter demotes 2–3 character mixed-case scientific units/symbols (`pH`, `pKa`, `kDa`, `mM`, `µM`, `IgG`, `IgA`) to `low-priority-fragment-or-noise` ("Short Unconfirmed Token") whenever they lack digits or uppercase-only form.
  2. **Narrow 4-pair notation guard (`shared-terminology-review.ts:76-206`):** `verifyProtectedScientificNotation` only explicitly guards 4 hardcoded pairs (`p53/P53`, `Co/CO`, `CD4+/CD4++`, `Fe2+/Fe3+`). It misses:
     - Case-sensitive chemical/SI pairs: `pH`/`PH`, `No`/`NO` (nitric oxide vs. "No"), `mM`/`MM`, `mW`/`MW`, `ms`/`MS`, `kDa`/`KDA`.
     - **Partial Greek loss:** Checks only whether *any* Greek character remains — so `TNF-α and IL-1β` mutated to `TNF-α and IL-1beta` passes unflagged!
     - **Unicode superscript/subscript & charge state mutations:** `Ca²⁺` -> `Ca2+`, `Cu+` -> `Cu2+`, `H₂O₂` -> `H2O2`, `α-SMA` -> `a-SMA`.
     - **Turkish `I`/`ı`/`İ`/`i` case corruption** in protected acronyms/symbols.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Replace the 4-pair list with structural scientific-token invariants: exact per-character Greek multiset preservation, exact charge/superscript/subscript/valence token equality, exact case-sensitive chemical/SI allowlist (`pH`, `pKa`, `kDa`, `mM`, `µM`, `NO`, `CO`, `IgG`, `mRNA`, `siRNA`, `cDNA`, `qPCR`), and exempt verified scientific symbol patterns from the short-token noise demotion in `candidate-quality.ts`.

---

### TF2-F-016 — Periodontology Overfitting & Turkish Tokenization Bugs in Candidate Scoring
- **Severity:** Medium-High (Generalizability & Bilingual Correctness) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/candidate-quality.ts:214-225, 311-312, 363, 542`, `src/application/scientific-candidates.ts:468`, `src/features/extraction/ExtractionWorkspace.tsx:199`
- **Root Cause:**
  1. **Domain overfitting:** `ExtractionWorkspace.tsx:199` defaults `researchField` to `'Periodontology / dentistry'`. `candidate-quality.ts:214-225` hardcodes `SCIENTIFIC_AFFIX_PATTERN` with `periodont|gingiv|alveol|crevicular`, and `lines 311-312` hardcode test-fixture phrases (`synthetic\s+cohort|illustrative`) into `STUDY_LOCAL_LABEL_PATTERN`. Researchers in oncology, physics, materials science, or linguistics receive distorted relevance scores.
  2. **Turkish `.toLowerCase()` stopword failure (`candidate-quality.ts:363`):** Standard JS `.toLowerCase()` converts Turkish `'İçin'` to `'i\u0307çin'` (combining dot above), failing exact lookup against NFC `'için'` in the Turkish stopword table.
  3. **Acronym regex gaps (`candidate-quality.ts:542`):** Only permits ASCII capitals plus 3 Greek letters, missing Turkish uppercase acronyms (`TÜBİTAK`, `İMM`, `ÇAP`, `ÖG`) and uppercase Greek (`Δ`, `Ω`, `Σ`).
  4. **Quadratic acronym scan (`scientific-candidates.ts:468`):** Linear backward token scan (`O(A * T)`) per parenthetical acronym plus English-only S2 heuristic grammar.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Replace hardcoded periodontology affixes with neutral default domain + selectable Domain Profile Packs (`TF2-N-004`); use `turkishSurfaceLowercase` + NFC normalization for Turkish stopwords; extend acronym regex with Turkish capitals and full Greek range; bound backward acronym expansion scan to `<= 12` tokens (`O(A)`).

---

### TF2-F-017 — Incomplete Provenance on Metadata-Only and AI-Assisted Promotions
- **Severity:** Medium-High | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/staging-promotion.ts:456-475, 804, 1138, 1144-1155`
- **Root Cause:** Directly examining the G05 closure provenance requirement:
  1. Promoting **only** `subjectField` or `definition` to an existing concept emits `updateConceptMetadata` (`lines 1144-1155`) with **zero provenance record** (canonical `Provenance` only attaches to `expressionId`, and `definition.evidenceIds` is hardcoded to `[]`).
  2. When a human accepts a Layer 4 AI-generated translation or definition in Staging and promotes it, the created `Provenance` records solely `origin: 'staged-import'` with **no trace of the human-approved AI origin** (provider, model, review objective, approval timestamp).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Extend `StructuredProvenanceRef` with optional `aiAssistance?: { providerId, modelId, objective, humanDecision: 'accept' | 'edit' }` and allow concept-level / definition-level provenance attachment on `updateConceptMetadata`.

---

### TF2-F-018 — Unresolved IMRaD Auto-Segmentation (`F-06`) & Stale Turkish Morphology Disclosure
- **Severity:** Medium | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/writing-qa-engine.ts:55, 154, 262, 378`
- **Root Cause:**
  1. `TF-RESEARCH-01` Finding `F-06` remains **STILL OPEN**: running `single-document` QA on a Markdown manuscript with `declaredSection: 'all'` never segments prose by IMRaD headings (`# Introduction`, `# Methods`, `# Results`, `# Discussion`), silently skipping section-scoped WP05 editorial rules.
  2. `writing-qa-engine.ts:55` still emits a static disclosure string stating Turkish morphology is deferred to WP07 — even when `enableTurkishMorphologyAdvisories === true` and `tr-morph-v2` is actively running!
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Reuse `classifyHeadingSection` across Markdown headings when `declaredSection === 'all'`, and dynamically reflect active `tr-morph-v2` status in the disclosure text.

---

### TF2-F-019 — Six `window.confirm(...)` Dialogs Break Sandboxed Iframe Hosting
- **Severity:** Medium | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/features/phrasebank/PhrasebankWorkspacePanels.tsx:87`, `src/features/turkish/TurkishWorkspace.tsx:288`, `src/features/writing-qa/WritingQaWorkspace.tsx:232, 236, 441, 559`
- **Root Cause:** Native `window.confirm()` is blocked (returns `false` silently without showing a dialog) in cross-origin sandboxed iframes (including Google AI Studio preview and embedded LMS/editorial portals), rendering those delete/reset actions completely inoperable.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Replace all 6 calls with a shared accessible `<ConfirmDialog>` modal component supporting keyboard focus trap and Escape dismissal.

---

### TF2-F-020 — Eager Hidden-Tab Mounting, Render-Loop `JSON.stringify`, and Main-Thread ONNX Inference
- **Severity:** Medium (Performance) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/features/exchange/ExportWorkspace.tsx:259-275`, `src/features/exchange/StagingCollectionsWorkspace.tsx:2667` (`SUG-01`), `src/adapters/local-model/transformers-embeddinggemma2.ts`
- **Root Cause:**
  1. `ExportWorkspace.tsx:259-275` mounts `DataOperationsPanel`, `StagingCollectionsWorkspace` (3,669 LOC + 2,076-LOC G05 panel), `BackupPanel`, and `QualityInspectorPanel` simultaneously using `style={{ display: 'none' }}`, triggering IndexedDB reads, reconciliation memos, and DOM bloat even when the user only visits `/exchange` to download a backup.
  2. `StagingCollectionsWorkspace.tsx:2667` computes `JSON.stringify(row.originalValues) !== JSON.stringify(row.workingValues)` per row inside the render loop (up to 2,000 serializations per keystroke!).
  3. `transformers-embeddinggemma2.ts` sets `wasm.proxy = false` and `numThreads = 1`, blocking the UI main thread during CPU/WASM local embedding generation.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Lazy-mount inactive `/exchange` tabs (preserving collection state in a lightweight context); replace render-loop `JSON.stringify` with a precomputed `isWorkingModified` boolean/digest memoized on row edit; offload EmbeddingGemma 2 inference to a dedicated Web Worker (`TF2-N-005`).

---

### TF2-F-021 — Internal Engineering Jargon & Synthetic Test Buttons Exposed in Production UI
- **Severity:** Medium (UX & Trust) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** 52 lines across 7 TSX files (29 in `StagingCollectionsWorkspace.tsx`, plus `StagingPromotionAndAiPanel.tsx`, `ExportWorkspace.tsx`, `ExtractionWorkspace.tsx`, `AiReviewPanel.tsx`, `SettingsWorkspace.tsx`, `WritingQaWorkspace.tsx`)
- **Root Cause:** Production researcher UI displays internal engineering labels (`G04`, `G05`, `WP03`, `WP05`, `FC-B09`, `G4 Not Ready`, `SIWC`, `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false`) alongside prominent buttons to load synthetic test workloads (`Load G04 Cases A–F`, `Load 2,000-Row Scale Workload`, `WP03 Fixture`).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Replace all internal milestone codes with plain academic language in EN/TR, and move synthetic benchmark/test loaders behind a collapsible "Sample Data / Developer Diagnostics" drawer (hidden by default unless `?diagnostics=1` or Settings toggle is enabled).

---

### TF2-F-022 — Three Competing i18n Systems, Hardcoded English UI, and Brittle Error-String Matching
- **Severity:** Medium (Maintainability & Bilingual Quality) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/i18n/locale-catalog.ts` (5,732 LOC, 477 KB), `src/features/writing-qa/WritingQaWorkspace.tsx:45-69`, `src/features/turkish/TurkishWorkspace.tsx`, G04/G05 & Saved Lexicon TSX panels
- **Root Cause:** Three incompatible localization approaches coexist: (1) monolithic 477 KB `locale-catalog.ts` (2,843 EN / 2,843 TR keys eagerly bundled into every page), (2) hundreds of inline `tr ? '...' : '...'` ternaries in G02/G04/G05 panels, and (3) local `COPY` objects plus brittle error-message substring matching against Turkish text in `TurkishWorkspace.tsx`. Meanwhile `WritingQaWorkspace.tsx:45-69` leaves filter checkboxes hardcoded in English.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Split `locale-catalog.ts` into route-level lazy namespaces (`common`, `discover`, `lexicon`, `staging`, `studio`, `settings`), migrate inline ternaries and `WritingQaWorkspace` checkboxes into typed message catalogs, and switch error handling in `TurkishWorkspace.tsx` to stable machine `errorCode` enums.

---

### TF2-F-023 — Host-Locale Non-Determinism (`.localeCompare()`) Regression
- **Severity:** Medium (Determinism Contract) | **Evidence:** `CONFIRMED-SOURCE`
- **Locations:** `src/application/discover-ai-review.ts`, `src/features/enrichment/enrichment-controller.ts`, `src/features/exchange/StagingCollectionsWorkspace.tsx`, `src/features/library/CurationPanel.tsx`
- **Root Cause:** Although `TF-RESEARCH-01` Finding `F-10` eliminated `.localeCompare()` from `quality-inspector.ts`, four newer modules reintroduced `.localeCompare()`, causing OS/browser locale-dependent sort ordering (particularly acute between `en-US` and `tr-TR` dotted/dotless `I`/`İ` collation).
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Replace all 4 call sites with `compareCodeUnits` (or an explicit locale-pinned `Intl.Collator('tr-TR')` solely for user-visible Turkish alphabetical display, never for digest/plan ordering) and enforce a zero-`.localeCompare()` lint rule across `src/application/`.

---

### TF2-F-024 — Real-User Document Format Ceiling, Fail-Closed CSV Intake, and Turkish Read-Only Silo
- **Severity:** Medium (Product Adoption Blocker) | **Evidence:** `CONFIRMED-SOURCE` + `INTENTIONAL-RESTRICTION`
- **Locations:** `src/application/extraction.ts:240-242`, `src/features/exchange/StagingCollectionsWorkspace.tsx:776-813`, `src/features/turkish/TurkishWorkspace.tsx`
- **Root Cause:**
  1. `extraction.ts:240-242` explicitly throws `RangeError` on `.docx`, and `.pdf` is unsupported — forcing researchers to manually copy-paste real academic papers into plain text/Markdown.
  2. `StagingCollectionsWorkspace.tsx:776-813` enforces `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false` via SHA-256 fixture allowlist, preventing any real researcher spreadsheet from entering Staging today (an `INTENTIONAL-RESTRICTION` pending Gate G4, yet surfaced with cryptic engineering error messages).
  3. `/turkish` (`TurkishWorkspace.tsx`) offers zero button to stage or send a discovered Turkish inflected/unknown surface to `/extraction` or `/library`.
- **Concrete Remediation (`CONCEPTUAL-PROPOSAL` — proposed / NOT executed):** Design a G1-qualified client-side DOCX/PDF scholarly extractor (`TF2-N-001`), build a formal G4-gated safe CSV/TSV intake pipeline with formula neutralization and quarantine preview (`TF2-I-007`), and add a 1-click "Stage for Lexicon Curation" handoff from `/turkish` (`TF2-I-004`).

---

## 3. Consolidated Verdict on Mandatory Suggestions `SUG-01` and `SUG-02` (Defect Lens)

| Suggestion | Target Path | Status Verdict | Core Finding |
|---|---|---|---|
| **SUG-01** | `src/features/exchange/StagingCollectionsWorkspace.tsx` | **`EXISTING` (DO NOT RECREATE; REFACTOR & FIX IN-PLACE)** | Already shipped at 3,669 LOC (paired with 2,076-LOC `StagingPromotionAndAiPanel.tsx`). Recreating a base component would destroy working G04/G05 functionality and E2E selectors while failing to solve the real defects: cross-collection RAM AI leak (`TF2-F-009`), render-loop `JSON.stringify` (`TF2-F-020`), eager hidden mount (`TF2-F-020`), 29 jargon strings (`TF2-F-021`), and monolith coupling. |
| **SUG-02** | `src/adapters/storage/staging-collections-store.ts` | **`EXISTING` (DO NOT RECREATE; HARDEN CONCURRENCY & PERFORMANCE)** | Already shipped at 2,834 LOC implementing `termforge-staging-v1` with RAM-only default, opt-in persistence, recursive forbidden-key rejection, `storeEpoch`/`expectedCollectionRevision` CAS, and `BroadcastChannel`. Recreating it is redundant and dangerous; fix the 3 actual defects in-place: non-transactional `readAll()`, `O(N_total)` `saveCollection()` rewrites, and omitted `promotionReceipts` quota bytes (`TF2-F-013`). |

*(Full architectural dispositions for `SUG-01` and `SUG-02` are detailed in [Report 06](./06-existing-capability-improvements-and-consolidation.md) and [Report 08](./08-prioritized-roadmap-traceability-and-six-cycle-review.md).)*

---

*Next report:* [03 — UX, UI, Accessibility, and End-to-End User Journeys](./03-ux-ui-and-user-journeys.md)
