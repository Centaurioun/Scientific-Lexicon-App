# WP05 Acceptance, Interchange & Licensed Corpus Roadmap (`P1–P10`)

- **Date:** `2026-11-30`
- **Work Package:** `docs/WP05_PHRASEBANK_EDITORIAL.md` (`P1–P10`) & `docs/handoffs/WP04-CLOSE-WP05-START.md`
- **Design Specification:** `docs/superpowers/specs/2026-12-01-wp05-phrasebank-editorial-design.md`
- **Starting Baseline Preserved:** WP03 native `173/173` PASS at `e9f91a3b816b999599f19172cdcd84fd9f9cda23` (run `46058256556`); WP04 native `199/200` (run `46518787729` at `c0bf5e070e13660627771e150b039bcd407a70de`, `S4` timeout remediated in `P1`).
- **Canonical Lockfile & Dependencies Preserved:** Exact `15` direct dependencies (`5` runtime + `10` devDependencies) unchanged in `package.json`; canonical npm `package-lock.json` SHA-256 `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033` untouched on GitHub (omitted in AI Studio Bun container, never fabricated locally).
- **Verdict:** **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Unchanged Gate Boundaries:**
  - `G2 Starter & Architecture Baseline`: **ACCEPTED** (preserved)
  - `WP01 Complete Core Application`: **ACCEPTED** (bounded synthetic scope)
  - `WP02 Scientific Intelligence`: **ACCEPTED** (bounded synthetic scope; `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`)
  - `WP03 Data Operations`: Native `173/173` PASS preserved; combined native CI rerun **PENDING**
  - `WP04 Source Enrichment & AI`: `P1 (T1–T3)` local transition gate **PASS** (`docs/evaluation/WP04-TRANSITION-HARDENING.md`); independent native GitHub Actions CI rerun **PENDING**
  - `G4 Real-Data Readiness`: **`NOT READY`**
  - `G5 Scientific Accuracy`: **`NOT ESTABLISHED`**
  - `G6 Release Approval`: **`NOT APPROVED`**
  - `WP06 / WP07 Boundary`: **STOPPED STRICTLY BEFORE WP06** (zero writing/translation QA execution, zero Turkish NLP/morphology, zero external AI/corpus connectors, zero real data)

---

## 1. `P1–P10` Finite Task Status Matrix

| Task | Scope | Status | Evidence / Boundary |
|---|---|---|---|
| **P1 (`T1–T3`)** | WP04 transition remediation (`T1` `s4` IndexedDB hydration stall root cause & loopback origin check; `T2` zero-gap synchronous pre-dispatch live authorization boundary in `DataOperationsSessionController` & `EnrichmentSessionController`; `T3` `addExpression`-only enrichment planner narrowing, strict synthetic evidence binding, explicit `mixed-supported-and-unverified` separation, `200`-test total erratum) | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(Local Transition Gate `CLOSED—VERIFIED`; independent native CI rerun pending)* | `docs/evaluation/WP04-TRANSITION-HARDENING.md`, `tests/unit/h1-h2-data-operations-hardening.test.ts`, `tests/unit/wp04-privacy-recovery.test.ts`, `tests/unit/enrichment-planner.test.ts`, `tests/unit/review-comparison.test.ts`, headless Chromium `s4-enrichment-review.spec.ts` (`2/2` PASS) & `s3-data-operations.spec.ts` (`1/1` PASS). |
| **P2** | Separate strict versioned Phrase & Editorial domain (`schemaVersion: 1`, `PhraseRecord`, `PhraseVariantRecord`, `EditorialRuleRecord`, `EditorialProfileRecord`, `PhraseEditorialWorkspaceSnapshot`, opaque IDs, exact UTF-16 Unicode preservation, orphan/duplicate/cap/control-char fail-closed checks) | **`CLOSED—VERIFIED`** *(Local unit/typecheck/build PASS; native CI pending)* | `src/domain/phrasebank.ts`, `tests/unit/phrasebank-domain.test.ts` (`2/2` PASS). Canonical `src/domain/schema.ts` v1 & `dexie-library.ts` untouched. |
| **P3** | Reviewed immutable session edits (`proposePhraseEditorialChange`, `approvePhraseEditorialChange`, `applyPhraseEditorialChange`, canonical SHA-256 digest binding, before/after previews, base revision / per-entity optimistic revision checks, idempotent batch replay, zero canonical writes, zero undefined-key canonical-JSON drift) | **`CLOSED—VERIFIED`** *(Local unit/typecheck/build PASS; native CI pending)* | `src/application/phrasebank-session.ts`, `tests/unit/phrasebank-session.test.ts` (`2/2` PASS). |
| **P4** | Local exact UTF-16 search & multi-facet filters (Language, IMRaD Section, Rhetorical Function, Register, Kind, Variant Role, deterministic sort, optional explicitly separate advisory case-folded lookup), project-authored synthetic EN/TR IMRaD sample (`explicit load only`), bounded local 2–5 token n-gram demo (exact UTF-16 spans, `et al.` preserved, nested indicators, descriptive frequency only) | **`CLOSED—VERIFIED`** *(Local unit/typecheck/build PASS; native CI pending)* | `src/domain/synthetic-phrasebank-sample.ts`, `src/application/phrasebank-discovery.ts`, `tests/unit/phrasebank-discovery.test.ts` (`3/3` PASS). |
| **P5** | Declarative literal editorial/translation profiles (`preferred-form`, `avoid-form`, `case-policy`, `abbreviation-policy`, zero regex, `advisoryOnly: true`), deterministic `detectEditorialRuleConflicts` (never silently resolves contradictions), typed read-only `Wp06EditorialQaPolicyProjection` (`wp06AuditExecuted: false`, protected canonical surfaces passed read-only) | **`CLOSED—VERIFIED`** *(Local unit/typecheck/build PASS; native CI pending)* | `src/application/editorial-profiles.ts`, `tests/unit/editorial-profiles.test.ts` (`2/2` PASS). |
| **P6** | Separate portable workspace envelope (`termforge-phrase-editorial-workspace` v1, canonical JSON SHA-256 tamper/corruption integrity check, `<= 2 MiB`, `<= 200k` chars, depth `<= 16`, fatal UTF-8, forbidden prototype keys rejected, canonical `termforge-backup` v1 rejected fail-closed, explicit synthetic consent + empty-target/discard confirmation) & CSV/MD/TXT presentation exports with formula-injection protection and explicit `PhrasebankExportLossReport` | **`CLOSED—VERIFIED`** *(Local unit/typecheck/build PASS; native CI pending)* | `src/domain/phrasebank-portable.ts`, `src/application/phrasebank-export.ts`, `tests/unit/phrasebank-portable.test.ts` (`3/3` PASS). |
| **P7** | Accessible `/phrasebank` route linked from `/exchange` (`data-testid="nav-phrasebank-link"`), preserving WP01 `/` shell invariant (`AppHeader.tsx` untouched), prominent unsaved-session warning banner, race-hardened `PhrasebankSessionController`, 4 tabs (`Phrases & Collocations`, `Editorial Profiles & Rules`, `Bounded N-Gram Demo`, `Portable Save / Open & Export`), pagination (`25/page`), read-only canonical concept lookup | **`CLOSED—VERIFIED`** *(Local build + live headless Chromium E2E & visual inspection PASS; native CI pending)* | `src/app/phrasebank/page.tsx`, `src/features/phrasebank/phrasebank-controller.ts`, `src/features/phrasebank/PhrasebankWorkspace.tsx`, `src/features/exchange/ExportWorkspace.tsx`. |
| **P8** | Privacy, controller cancellation/unmount/clear-session/pre-read-2MiB race drills, failure drills (tamper, malformed UTF-8, prototype keys, depth `> 16`, non-empty reopen refusal), bounded-scale observations at hard caps (`1000` phrases / `3000` variants / `250` rules / `20` profiles), and full browser reload/isolation/reopen E2E | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(Unit + local Chromium E2E `2/2` PASS; native GitHub Actions CI pending)* | `tests/unit/wp05-privacy-scale.test.ts` (`4/4` PASS), `tests/e2e/s5-phrasebank-editorial.spec.ts` (`2/2` clean-context PASS locally). |
| **P9** | Interchange format crosswalk & loss analysis (`TBX-Basic` ISO 30042, `TMX 1.4b`, optional `XLIFF`), licensed corpus provenance & rights gates (`R22–R27`, `R34`, `R42`, Elsevier OA corpus v2 candidate only, Manchester/BAWE & unlicensed medical corpora `HOLD`), future schema v2 / durable browser phrasebank / combined backup & G4 workstation roadmap | **`CLOSED—VERIFIED`** *(Documentation & architectural boundary complete; zero XML parser or fake TBX/TMX support)* | Section 6 of this report. |
| **P10** | Integrated verification, acceptance documentation, ledger/index updates, temp artifact cleanup, and hard stop before WP06 | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(All local deliverables complete; independent native GitHub Actions CI pending)* | `docs/evaluation/WP05-ACCEPTANCE.md`, `docs/handoffs/WP05-IMPLEMENTATION-LEDGER.md`, `docs/handoffs/CURRENT-STATE.md`, `docs/README.md`. |

---

## 2. Schema, Hard Caps & Portable vs. Canonical Boundary

### 2.1 Separate Phrase & Editorial Workspace Limits (`src/domain/phrasebank.ts`)

| Dimension | Hard Cap (Fail-Closed) | Enforcement Boundary |
|---|---|---|
| Schema Version | `1` (`PHRASEBANK_SCHEMA_VERSION`) | `PhraseEditorialWorkspaceSnapshotSchema` |
| Phrases | `<= 1,000` | Domain schema + UI metrics |
| Variants | `<= 3,000` (each phrase requires `>= 1` variant; exact `(phraseId, language, text)` uniqueness) | Domain schema `superRefine` |
| Literal Editorial Rules | `<= 250` (`advisoryOnly: true`, zero regex) | Domain schema |
| Editorial Profiles | `<= 20` (all `ruleIds` verified against workspace rules) | Domain schema `superRefine` |
| Text Field Length | `<= 8,192` UTF-16 code units; unsafe ASCII control chars rejected | `SafeBoundedTextSchema` |
| Operations per Reviewed Batch | `<= 250` atomic ops | `PhraseEditorialChangePayloadSchema` |
| Portable Workspace File | `<= 2 MiB` (`2,097,152` bytes) pre-read & post-read; `<= 200,000` UTF-16 chars; JSON depth `<= 16` | `PhrasebankSessionController.stagePortableFileUpload` + `parseAndVerifyPhraseEditorialPortableBytes` |
| Bounded N-Gram Demo | `<= 50,000` UTF-16 chars; `2–5` contiguous tokens within sentence/section; `<= 200` candidates | `extractBoundedLocalNgramCandidates` |

### 2.2 Strict Separation: Portable Phrase/Editorial Workspace vs. Canonical Library Backup

| Property | Canonical Backup (`termforge-backup` v1) | Separate Portable Workspace (`termforge-phrase-editorial-workspace` v1) |
|---|---|---|
| Authority | Canonical IndexedDB `LibrarySnapshot` (`schema.ts` v1) | Session-only in-memory Phrasebank & Editorial workspace (`phrasebank.ts` v1) |
| Persistence on Reload | Persisted in browser IndexedDB (`dexie-library.ts`) | **Lost on page reload** (zero hidden IndexedDB, `localStorage`, or `sessionStorage`) |
| Cross-Compatibility | **Mutually exclusive** — `parseBackupFileText` rejects phrasebank files | **Mutually exclusive** — `parseAndVerifyPhraseEditorialPortableBytes` explicitly rejects `termforge-backup` v1 |
| Integrity Envelope | SHA-256 over canonical `LibrarySnapshot` (`<= 16 MiB`) | SHA-256 over canonical envelope core (`<= 2 MiB`, `<= 200k` chars); tamper/corruption check only, **not** cryptographic publisher authenticity |
| Restore Guard | Empty-origin / explicit confirmation in `/exchange` | Explicit synthetic-only consent (`G4 NOT READY`) + empty workspace or explicit discard confirmation |

---

## 3. Typed WP06 QA Policy Interface (`src/application/editorial-profiles.ts`)

WP05 exposes `buildWp06EditorialQaPolicy(snapshot, profileId, protectedCanonicalSurfaces)` returning a frozen `Wp06EditorialQaPolicyProjection` (`policyVersion: 1`):
- Explicitly sets `advisoryOnly: true`, `autoApplyForbidden: true`, and `wp06AuditExecuted: false`.
- Projects active literal rules (`Wp06LiteralRuleProjection`), preferred phrase variants (`Wp06PreferredVariantProjection`), unresolved `EditorialRuleConflict[]` (never silently auto-resolved), and read-only `protectedCanonicalSurfaces` so future WP06 advisory checks never recommend overriding user-confirmed canonical scientific expressions.
- **Hard stop:** WP05 does **not** execute manuscript/translation QA audits, rewrite sentences, or add Turkish morphological analysis.

---

## 4. Exact Verification Evidence, Commands & Bounded-Scale Observations

### 4.1 Local AI Studio Verification (Executed After Final Edits)

| Check | Exit Code | Exact Result |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | `0` | **`PASS`** — `0` TypeScript errors across `src/` and `tests/`. |
| `npm run test` (`vitest run`) | `0` | **`PASS`** — **`45` test files / `185` unit tests PASS** (`+6` new WP05 test files / `+16` new WP05 tests on top of the `P1` `39`-file / `169`-test baseline; all WP01–WP04 regressions preserved). |
| `next build` (`compile_applet`) | `0` | **`PASS`** — Production Next.js build (`/`, `/library`, `/extraction`, `/exchange`, `/enrichment`, `/phrasebank`) succeeded cleanly (`package.json` intentionally omits a `lint` script in the qualified 15-package baseline). |
| `npx playwright test --list` | `0` | **`PASS`** — **`21` E2E spec files / `31` tests** discovered (preserving all `30` prior E2E specs + new `tests/e2e/s5-phrasebank-editorial.spec.ts`). |
| Local Headless Chromium E2E (`s5`, `s4`, `s3` against `http://127.0.0.1:3000`) | `0` | **`PASS`** — `s5-phrasebank-editorial.spec.ts` (`3/3` clean runs: `9.1s`, `6.1s`, `6.8s`), `s4-enrichment-review.spec.ts` (`PASS`, `6.3s`), `s3-data-operations.spec.ts` (`PASS`, `5.4s`); `0` external HTTP requests, `0` console errors, `0` page errors. (`shell.spec.ts` verified all `/` nav-link invariants intact and only exited on its untouched port-`3100` origin filter, which runs natively on port `3100` in GitHub Actions.) |
| Live Visual Inspection (`playwright-cli` desktop `1440×900` screenshots) | `0` | **`PASS`** — Verified initial empty session state, unsaved-session warning banner, loaded synthetic EN/TR IMRaD sample, compact 4-column filter grid, editorial conflict inspector, and WP01 `/` header preservation (`0` console errors/warnings). |

### 4.2 Breakdown of New WP05 Unit Tests (`6` files / `16` tests)
- `tests/unit/phrasebank-domain.test.ts`: `2` tests (`PASS`)
- `tests/unit/phrasebank-session.test.ts`: `2` tests (`PASS`)
- `tests/unit/phrasebank-discovery.test.ts`: `3` tests (`PASS`)
- `tests/unit/editorial-profiles.test.ts`: `2` tests (`PASS`)
- `tests/unit/phrasebank-portable.test.ts`: `3` tests (`PASS`)
- `tests/unit/wp05-privacy-scale.test.ts`: `4` tests (`PASS`)

### 4.3 Bounded-Scale Observations (`tests/unit/wp05-privacy-scale.test.ts`)
- **Hard-Cap In-Memory Probe (`1,000` phrases / `3,000` variants / `250` literal rules / `20` profiles):** Combined schema parse + exact UTF-16 search + pairwise conflict detection + `3,000`-row CSV presentation export completed in **`~311 ms`** total; attempting to serialize that full hard-cap workspace into the `<= 200,000`-char portable envelope failed closed cleanly (`exceeds maximum 200000 characters`), and `1,001` phrases failed closed at schema validation.
- **Portable-Safe Scale Probe (`100` phrases / `200` variants / `40` rules / `5` profiles):** Serialized cleanly well below the `2 MiB` / `200,000`-char caps and passed full SHA-256 verification and exact round-trip parity.

### 4.4 Real Defects Caught & Fixed During WP05 TDD & Visual Review
1. **Cross-case `p53`/`P53` metadata bleed in synthetic sample (`src/domain/synthetic-phrasebank-sample.ts`):** `usageRestrictions` on `syn-phr-methods-p53-05` and `syn-phr-results-P53-06` initially mentioned the opposite-case symbol, causing exact search for `p53` to match both entries; caught by TDD (`phrasebank-discovery.test.ts`) and fixed so exact `p53` and `P53` isolate cleanly while advisory case-folded search returns both.
2. **Own `undefined` optional keys rejected by strict `canonicalJson` (`phrasebank-controller.ts`, `phrasebank-session.ts`):** Passing `{ grammaticalPattern: undefined }` triggered `canonicalJson`'s strict non-JSON property rejection during SHA-256 digesting; caught by `wp05-privacy-scale.test.ts` and fixed via conditional property spreading + `stripUndefined` helper.
3. **Desktop viewport filter density & tab bar alignment (`PhrasebankWorkspace.tsx`):** Round 1 screenshot review (`1440×900`) showed full-width trailing gray tab bar and 3-row filter grid pushing loaded phrase cards below the fold; refined with `alignSelf: 'flex-start'` on `.tabs` and tighter 4-column responsive filter tracks.

### 4.5 Honest Environment Limitations
- **AI Studio Bun Container omits `package-lock.json`:** `npm run test:gate` cannot validate the root npm lockfile inside AI Studio; canonical lockfile SHA-256 `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033` remains untouched on GitHub.
- **Independent Native GitHub Actions CI Pending:** `.github/workflows/termforge-native-qualification.yml` (`npm ci`, `npm run test:gate` [`4`], `npm run test` [`185`], `npm run build`, and `npm run test:e2e` [`31`] on port `3100` — **`220` native automated tests**) must execute after manual owner sync before final WP04+WP05 native qualification can be declared.

---

## 5. Complete Changed Paths (`P1–P10`)

### Created
- `src/domain/phrasebank.ts`
- `src/domain/synthetic-phrasebank-sample.ts`
- `src/domain/phrasebank-portable.ts`
- `src/application/phrasebank-session.ts`
- `src/application/phrasebank-discovery.ts`
- `src/application/editorial-profiles.ts`
- `src/application/phrasebank-export.ts`
- `src/features/phrasebank/phrasebank-controller.ts`
- `src/features/phrasebank/PhrasebankWorkspace.tsx`
- `src/app/phrasebank/page.tsx`
- `tests/unit/phrasebank-domain.test.ts`
- `tests/unit/phrasebank-session.test.ts`
- `tests/unit/phrasebank-discovery.test.ts`
- `tests/unit/editorial-profiles.test.ts`
- `tests/unit/phrasebank-portable.test.ts`
- `tests/unit/wp05-privacy-scale.test.ts`
- `tests/e2e/s5-phrasebank-editorial.spec.ts`
- `docs/evaluation/WP04-TRANSITION-HARDENING.md`
- `docs/evaluation/WP05-ACCEPTANCE.md`
- `docs/handoffs/WP05-IMPLEMENTATION-LEDGER.md`

### Modified
- `src/features/exchange/data-operations-controller.ts` (`P1 T1/T2`)
- `src/features/enrichment/enrichment-controller.ts` (`P1 T2`)
- `src/features/enrichment/EnrichmentWorkspace.tsx` (`P1 T3`)
- `src/domain/review-guard.ts` (`P1 T3`)
- `src/application/enrichment-planner.ts` (`P1 T3`)
- `src/domain/review-comparison.ts` (`P1 T3`)
- `src/features/exchange/ExportWorkspace.tsx` (`P7` secondary `/phrasebank` link)
- `tests/unit/h1-h2-data-operations-hardening.test.ts` (`P1 T2`)
- `tests/unit/wp04-privacy-recovery.test.ts` (`P1 T2`)
- `tests/unit/enrichment-planner.test.ts` (`P1 T3`)
- `tests/unit/review-comparison.test.ts` (`P1 T3`)
- `tests/e2e/s3-data-operations.spec.ts` (`P1 T1` loopback origin alignment)
- `tests/e2e/s4-enrichment-review.spec.ts` (`P1 T1` loopback origin alignment)
- `docs/handoffs/CURRENT-STATE.md` (superseding WP05 checkpoint appended)
- `docs/README.md` (superseding WP05 checkpoint appended)

### Verified Unchanged (Protected Baseline Files)
- `package.json` (`15` exact direct dependencies), `scripts/dev.mjs`, `next.config.ts` (`allowedDevOrigins`), `playwright.config.ts`, `.github/workflows/termforge-native-qualification.yml`
- `src/domain/schema.ts` (canonical schema v1), `src/domain/backup.ts` (`termforge-backup` v1), `src/adapters/storage/dexie-library.ts`, `src/components/AppHeader.tsx`

---

## 6. P9 — Interchange Format Crosswalk & Licensed Corpus / Schema v2 Roadmap

### 6.1 Currently Supported Formats (Exact Honest Scope)
1. **Canonical Terminology Backup:** `termforge-backup` v1 JSON (`src/domain/backup.ts`, SHA-256 verified, `<= 16 MiB`, `/exchange` only).
2. **Separate Portable Phrasebank & Editorial Workspace:** `termforge-phrase-editorial-workspace` v1 JSON (`src/domain/phrasebank-portable.ts`, SHA-256 verified, `<= 2 MiB`, `/phrasebank` only).
3. **Deterministic Presentation Exports (Non-Recoverable):** CSV (RFC 4180 + formula-injection neutralization), Markdown table (`.md`), and tab-delimited plain text (`.txt`), always accompanied by an explicit `PhrasebankExportLossReport`.
4. **NOT Supported (Explicitly Excluded — Zero XML Parser Added):** `TBX-Basic`, `TBX-Core`, `TMX 1.4b`, `XLIFF 1.2/2.x`, `SRX`, and `DOCX` (`D3 BLOCKED—CONDITIONAL EXCLUDED`). TermForge **never** labels CSV/JSON exports as TBX or TMX and includes zero XML parser in the qualified 15-package dependency baseline.

### 6.2 TBX-Basic (ISO 30042) vs. Scientific Terms & TMX 1.4b vs. Phrase Variants Crosswalk & Loss Matrix

| TermForge Domain Entity | Nearest Standard Construct | Structural Mismatch & Information Loss | Qualification Requirement Before Any Future Activation |
|---|---|---|---|
| **Canonical Scientific `Concept` + `Expression`** (`schema.ts` v1) | **TBX-Basic** `<conceptEntry>` / `<langSet>` / `<tig>` (`R23` Termate reference `cf909d5fe3950ede59a037481c83cdfbde779be8`) | TBX-Basic models concept-level terminology (preferred/admitted/deprecated terms, definitions, notes) and maps best to canonical scientific concepts—**not** rhetorical phrase frames or house-style rules. Lossy without custom `<descrip>`/`<admin>` extensions: exact `revision`, `appliedBatchIds`, `LanguageUse` (`shared` vs `undetermined`), and `ChangeSet` provenance/assertion ledger. | Dedicated XML parser security qualification (XXE, entity expansion / billion-laughs, DTD disabling, bounded depth/bytes), explicit TBX-Basic dialect profile selection, owner gate, and deterministic round-trip loss report. |
| **Academic `PhraseRecord` + `PhraseVariantRecord`** (`phrasebank.ts` v1) | **TMX 1.4b** `<tu>` / `<tuv>` / `<seg>` (reference `R24` Okapi/CheckMate, `R25` OmegaT) | TMX models aligned translation-memory sentence segments (`<tu>` asserts segment-level translation alignment). Phrasebank variants explicitly allow `unpaired` entries and `approximate-related` rhetorical frames across IMRaD sections (`rhetoricalFunction`, `section`, `register`, `grammaticalPattern`, `usageRestrictions`, `equivalenceKind`). Exporting unpaired or non-equivalent phrases as TMX `<tu>` falsely asserts 1:1 translation equivalence and loses all rhetorical/section/register metadata unless stuffed into non-standard `<prop>` tags. | Explicit prohibition against auto-emitting unpaired/approximate phrases as aligned `<tu>` pairs; bounded XML parser gate + owner approval. |
| **Optional Segment Review Exchange** | **XLIFF 1.2 / 2.x** (`<trans-unit>` / `<unit>`, `<note>`) | XLIFF is a localization workflow exchange format, not a phrasebank or terminology repository. Useful only if a future CAT workflow needs reviewable segment units with attached read-only terminology/style notes. | Deferred beyond WP05/WP06; requires CAT integration owner decision. |
| **Declarative `EditorialRuleRecord` & `EditorialProfileRecord`** | **Style Linter Rules** (`R26` Vale MIT `74aa23a8b7d131b08b423685fe4100127b5c6c6d`; commercial UX reference `R42` memoQ Qterm) | Neither TBX-Basic nor TMX represents scoped declarative house-style rules (`preferred-form`, `avoid-form`, `case-policy`, `abbreviation-policy`, conflict metadata). These remain strictly distinct editorial profile assets, never merged into TBX termbases or TMX translation memories. | Keep editorial profiles in TermForge's typed JSON policy schema (`Wp06EditorialQaPolicyProjection`); never overload TBX/TMX for style rules. |

### 6.3 Pinned Research Provenance & Licensed Corpus Acquisition Gates (Reusing Lab Snapshot `438da22aedcaa0eb51a8f5b49d249a0dd1d65c3a`)
- **`R22` Open Phrasebank** (MIT, `e785205836f1ef80eaf4c7f05ca231993577aad0`): Architectural inspiration for n-gram / rhetorical-function indexing only; **zero** upstream code copied, **zero** `trust_remote_code` or NLTK runtime downloads. Underlying corpora carry separate licenses:
  - **Elsevier OA CC-BY Corpus v2** (`DOI 10.17632/zm33cdndxs.2`): **`CANDIDATE ONLY`** — not downloaded, requires separate offline curation & attribution verification before any future dataset pack.
  - **Manchester Academic Phrasebank & BAWE**: **`HOLD`** — restrictive / non-redistributable licensing prohibits bundling or scraping.
- **`R26` Vale** (MIT, `74aa23a8b7d131b08b423685fe4100127b5c6c6d`): Architectural inspiration for declarative literal preference rules (zero regex in WP05; findings engine deferred to WP06).
- **`R27` BERTalign** (GPL-3.0, `681c84f27bb5de0708bb33035abfc0bcac6f5d66`): Standalone offline reference only; **copyleft GPL-3.0 + heavy ML runtime** strictly forbids embedding in TermForge browser app.
- **`R34` English–Turkish Medical Parallel Corpus** (`06549b7fe9243a5b2aff2548cfd568e57029d251`): **`HOLD`** — no verified permissive license observed; prohibited from ingestion.
- **`R23` Termate** (`cf909d5fe3950ede59a037481c83cdfbde779be8`), **`R24` Okapi/CheckMate**, **`R25` OmegaT**, **`R42` memoQ Qterm**: Reference-only dossiers for TBX dialect pitfalls, QA workflow separation, and terminology/editorial UX separation.

### 6.4 Future Canonical Schema v2, Durable Browser Phrasebank & G4 Workstation Gates
1. **Why Durable Browser Phrasebank / Combined Backup Is Deferred:** Canonical `src/domain/schema.ts` v1, `src/adapters/storage/dexie-library.ts`, and `src/domain/backup.ts` v1 are frozen for WP01–WP05 stability. Introducing durable IndexedDB storage for phrases/editorial profiles or combining them into a single backup requires an explicit owner-approved **Canonical Schema v2 Migration ADR** specifying:
   - Dexie version upgrade transaction + rollback/downgrade refusal tests;
   - Combined `termforge-backup` v2 envelope with backward-compatible v1 read migration and explicit `> 16 MiB` streaming/chunking strategy;
   - Explicit cross-library link integrity policy (whether `relatedCanonicalConceptIds` are soft links or enforced on canonical delete/merge).
2. **G4 Target Workstation Gates (Still `NOT READY`):** Before any real manuscript, clinical/scientific terminology, or licensed corpus data enters TermForge:
   - Native GitHub Actions CI passes across all `220` automated checks (`npm ci`, `test:gate`, `test`, `build`, `test:e2e`);
   - Real-browser storage durability, quota-exhaustion recovery, and multi-tab coordination benchmarks are qualified on target desktop workstations;
   - Legal/licensing review clears any third-party phrasebank or terminology corpus pack with explicit attribution manifests.
3. **Next Authorized Step:** Owner manually syncs/pushes to GitHub and runs `.github/workflows/termforge-native-qualification.yml` for independent native qualification of combined WP04 (`P1` remediation) + WP05 (`P2–P10`). **Stop strictly before WP06.**


## 2026-12-01 superseding native qualification
WP03 H1–H3, WP04 T1–T3 and WP05 bounded synthetic scope accepted at `21f8ea643a5e2fa77044250d1b6908bd5f578eb2`, run 46534490161, 222/222 PASS. See [combined final qualification](WP05-FINAL-QUALIFICATION.md). Historical pending/failure entries preserved. G4/G5/G6 unchanged; no real data or release.
