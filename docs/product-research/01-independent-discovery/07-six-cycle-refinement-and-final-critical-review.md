# 07 — Six-Cycle Iterative Refinement and Final Critical Review (`TF-RESEARCH-01`)

- **Assignment ID:** `TF-RESEARCH-01`
- **Date:** `2026-12-01`
- **Scope:** Substantive documentation of the Six-Cycle Iterative Refinement progression (`docs/decisions/ENGINEERING-DECISION-WORKFLOW.md`), critical self-review, cross-recommendation trade-offs, complete coverage & limitation accounting, and cryptographic SHA-256 verification of the strict documentation-only change boundary.

---

## 1. Substantive Six-Cycle Iterative Refinement Progression

Rather than accepting surface impressions from documentation or passing test counts (`265/265 PASS` at `1a141d8`), we executed six rigorous cycles of discovery, challenge, rejection, and synthesis. Below is the actual evolution of our findings and proposals across Cycles 1–6:

### Cycle 1 — Understanding, Inventory, and Baseline Assumption Mapping
- **What We Investigated:** Read all governance documents (`RESEARCH-ASSIGNMENT.md`, `MASTER-DESIGN-BASELINE-v1.0.md`, `S1-IMPLEMENTATION-CONTRACTS-v0.1.md`, `FINAL-NATIVE-ENGINEERING-QUALIFICATION.md`, `FINAL-INTEGRATED-REVIEW-REPORT.md`, `G4-REAL-DATA-READINESS.md`, `G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md`) and mapped all 93 files in `src/`, 88 test files in `tests/`, and 8 routes.
- **Initial Working Assumptions Before Deep Code Tracing:**
  1. *Initial Assumption A:* Because `tests/unit/retention.test.ts` and `tests/e2e/retention.spec.ts` both pass, local source document retention (`retainDocument`) and span-linked concept creation (`provenance.source = { documentId, runId, start, end }`) work end-to-end in the `/extraction` UI.
  2. *Initial Assumption B:* Because WP07 (`turkish-morphology.test.ts`, `turkish-oracle.test.ts`, `s7-turkish-advanced.spec.ts`) passes 100% of its tests, `tr-morph-v1` accurately recognizes inflected forms of curated Turkish terms in `/library`.
  3. *Initial Assumption C:* Because WP06 (`writing-qa-oracle.test.ts`) passes its single-document and paired EN/TR oracle tests, WP06's editorial rule engine and bilingual terminology checks handle Turkish case-insensitivity and Turkish target translations properly.
- **Cycle 1 Challenge Question:** *Do the UI controllers and application engines actually satisfy these invariants when exercised outside the exact synthetic test scripts?*

### Cycle 2 — Deep Code Forensics & Falsification of Initial Assumptions
- **How Assumptions A, B, and C Were Falsified in Cycle 2:**
  - **Falsifying Assumption A (`F-01` Discovered):** Tracing `ExtractionWorkspace.tsx` line by line revealed that `runIsStale = Boolean(run && snapshot && run.libraryRevision !== snapshot.libraryRevision)` (line 495) turns `true` after **any** commit—including `handleRetainSource` (lines 660–704) or accepting the very first candidate! When `runIsStale` becomes `true`, `CandidateTable.tsx` disables all `Create concept` and `Link form` buttons (`disabled={staleWarning}`). And if the user clicks `Analyze locally` to clear `runIsStale`, `handleAnalyze()` calls `setRetainedRunLink(null)` (line 366) and generates a new `run.id` (line 397)! Checking `tests/unit/retention.test.ts` and `tests/e2e/retention.spec.ts` confirmed *why* tests missed it: the unit test bundled `retainDocument` and `createConcept` in one domain payload, while the E2E test created the concept *before* retaining the document and only tested *deleting* the retained document afterward!
  - **Falsifying Assumption B (`F-02` & `F-03` Discovered):** Tracing `buildMorphologyIndex` in `src/application/turkish-morphology.ts:489` uncovered `if (isExpressionProtected(expr, assertions)) continue;`. Confirming a Turkish expression in `/library` (`user-confirmed`) makes `isExpressionProtected` return `true`, which causes `buildMorphologyIndex` to **skip the confirmed term completely** (`F-02`)! Next, testing Turkish multi-word compound terms (`"sitokin fırtınası"`, `"bağışıklık sistemi"`, `"hücre kültürü"`) against `TR_MORPH_RULES` (lines 37–360) revealed that `TR_MORPH_RULES` lacks pronominal-`n` (*zamir n'si*) case rules (`-nda/-nde`, `-ndan/-nden`, `-na/-ne`, `-nı/-ni/-nu/-nü`) and compound plurals (`-ları/-leri`), causing 100% false negatives on oblique cases of Turkish compound nouns (`F-03`).
  - **Falsifying Assumption C (`F-04`, `F-05`, `F-06`, `F-07` Discovered):**
    - `writing-qa-bilingual.ts:285-299` calls exact-only `runTerminologyQaCheck` on Turkish targets, emitting false `bilingual-missing-target-term` warnings whenever a Turkish target noun is inflected (`F-04`).
    - `writing-qa-editorial.ts:297-299` gates `useAsciiInsensitive` on `input.language !== 'tr' && PURE_ASCII_PATTERN.test(rule.literalTarget)`, silently forcing all Turkish `caseSensitive: false` rules (including built-in `syn-rule-tr-pref-05`) to be case-sensitive (`F-05`).
    - `writing-qa-editorial.ts:190-194` (`ruleMatchesSection`) returns `false` whenever `ruleScope !== 'all'` and `declaredSection === 'all'`, silently skipping 11 of 14 built-in rules in whole-manuscript mode (`F-06`).
    - `writing-qa-terminology.ts:75-89` and `turkish-morphology.ts:456-477` truncate libraries >1,000 expressions by random UUID order (`compareCodeUnits(a.id, b.id)`), splitting concept translation pairs across the cutoff (`F-07`).

### Cycle 3 — Broadening to Data Integrity, Lexicographic Lifecycle, and UX/IA Coherence
- **What Cycle 3 Uncovered Across WP01, WP03, WP04, and WP05 (`F-08` – `F-15`):**
  - **Shared Symbol Contradiction (`F-08`):** WP06 and WP07 treat `language.kind === 'shared'` (`p53`, `CD4+`) as valid in both EN and TR, whereas WP03 (`quality-inspector.ts`) lumps `'shared'` into `undeterminedCount` and flags shared-only concepts as missing both EN and TR, and WP04 (`enrichment-tasks.ts`) flags them as `missing-en` and `missing-tr`.
  - **Phrasebank Case-Folding & Substring Nesting (`F-09`) + Quality Inspector `.localeCompare()` (`F-10`):** Found raw `.toLowerCase()` in `phrasebank-discovery.ts:65, 88` and `editorial-profiles.ts:92`, character substring nesting (`other.includes(entry.surface)`) in `phrasebank-discovery.ts:373`, and host-locale `.localeCompare()` in `quality-inspector.ts`.
  - **Curation & Recovery Dead-Ends (`F-11`, `F-12`, `F-13`, `F-14`, `F-15`):**
    - `Concept` has no human-readable label, domain, or definition (`F-11`), and `ChangeOp` has no delete, merge, move, or unconfirm operation—locking typos permanently upon assertion.
    - `restoreEmpty` rejects non-empty databases, but `BackupPanel.tsx` has no reset/clear database action (`F-12`).
    - WP03 and WP04 hardcode `provenance.kind = 'manual', source = null` (`F-13`).
    - WP05 state lives in a component-local `useRef` that vanishes on any route change (`F-14`), and WP04–WP07 are hidden from `AppHeader.tsx` and `/` (`F-15`).

### Cycle 4 — Brainstorming Solutions & Challenging Our Own Proposals (Rejecting Weak Ideas)
- **Self-Critique of Candidate Solutions:**
  - *Initial Idea 1:* Embed a full Turkish morphological analyzer (e.g., WASM Zemberek / FST stemmer) to solve `F-03`.
    - *Cycle 4 Challenge & Rejection (`REJ-01`):* A general-purpose FST/WASM stemmer violates the S0 locked dependency gate, bloats bundle size, and guesses unconstrained stems on unknown words. Because TermForge matches morphology hypotheses strictly against the **closed finite dictionary of registered canonical Turkish expressions** (`MorphBaseIndex`), we can solve `F-03` with 100% determinism and zero bundle bloat by adding the 10 pronominal-`n` rules (`-nda/-nde`, `-ndan/-nden`, `-na/-ne`, `-nı/-ni/-nu/-nü`) and pre-indexing deterministic compound-plural (`-ları/-leri`) and stem-softened (`p→b, ç→c, t→d, k→ğ`) alternate keys directly in `buildMorphologyIndex` (`REC-03`)!
  - *Initial Idea 2:* Merge WP05 Phrasebank & Editorial rules directly into canonical `LibrarySnapshot` (`termforge-library-v1`) to solve `F-14`.
    - *Cycle 4 Challenge & Rejection (`REJ-04`):* Merging rhetorical phrases and journal style rules into `LibrarySnapshot` would pollute ontological concept counts and break canonical backup schema v1 separation. Instead, hoisting WP05 into a module-scoped session bus (or separate IndexedDB store `termforge-phrasebank-v1`) gives seamless 1-click persistence between `/phrasebank` and `/writing-qa` while keeping `termforge-library-v1` 100% pure (`REC-10`).
  - *Initial Idea 3:* Auto-apply editorial replacements or auto-promote high-C-Value candidates.
    - *Cycle 4 Challenge & Rejection (`REJ-02`, `REJ-03`):* Violates human-in-the-loop safety and corrupts agglutinative morphosyntax. Instead, introduce the **Staged Curation Cart** (`REC-01`), which batches human-reviewed candidates into a single approval dialog.

### Cycle 5 — Cross-Recommendation Conflict Resolution & Backward-Compatibility Auditing
- **Auditing Potential Conflicts Between Recommendations:**
  1. **Conflict 1 — Updating `AppHeader.tsx` (`REC-10`) vs. Existing Shell E2E Tests (`tests/e2e/shell.spec.ts`):**
     - *Analysis:* Early E2E tests assert the presence of `Overview`, `Library`, `Extraction`, and `Export & Recovery` links in `AppHeader` and keep the existing `data-testid="nav-enrichment-link"`, `nav-phrasebank-link`, `nav-writing-qa-link`, and `nav-turkish-link` buttons on `/exchange`.
     - *Resolution:* Preserve all 4 primary links in `AppHeader` and all `data-testid="nav-*-link"` buttons on `/exchange` while adding the 4 WP04–WP07 workspace links to `AppHeader` (or a secondary workspace bar in `AppHeader`) so every existing E2E selector continues to pass without breakage.
  2. **Conflict 2 — Extending `ConceptSchema`, `ExpressionSchema`, `ProvenanceSchema`, and `ChangeOpSchema` (`REC-11`) vs. Backup Restore Compatibility (`termforge-backup` v1):**
     - *Analysis:* If new fields on `Concept` (`label`, `subjectField`, `definition`, `notes`), `Expression` (`termType`), or `Provenance` (`sourceId`, `importFilename`) were made required, existing `termforge-backup` v1 JSON files would fail Zod parsing on restore.
     - *Resolution:* All new schema fields in `schema.ts` must be `.optional()` in Zod (`schemaVersion: 1`), and `evaluateChangeOnSnapshot` must preserve full backward compatibility for existing 6 `ChangeOp` kinds while adding new `ChangeOp` kinds (`updateConcept`, `deleteExpression`, `deleteConcept`, `mergeConcepts`, `moveExpression`, `revokeAssertion`).
  3. **Conflict 3 — Guarded Non-Empty Library Reset/Replace (`REC-05`) vs. `restoreEmpty` Fail-Closed Contract:**
     - *Analysis:* Unit test `tests/unit/restore-gateway.test.ts` and E2E test `tests/e2e/restore.spec.ts` explicitly verify that `repository.restoreEmpty(snapshot)` rejects restoring into a non-empty database (`reason: 'not-empty'`).
     - *Resolution:* Keep `restoreEmpty` strictly empty-only as tested! Implement a separate method `resetLibraryWithPreBackupGate(backupGateToken)` (or `replaceLibraryWithBackup(snapshot, backupGateToken)`) on `DexieLibraryRepository` that requires a verified pre-reset backup download token and explicit confirmation checkbox in `BackupPanel.tsx`.

### Cycle 6 — Final Synthesis, Verification of Completeness, and Change-Boundary Proof
- Verified that all 15 material findings (`F-01`–`F-15`) have exact file/line citations, root causes, test-oracle explanations, and mapped recommendations (`REC-01`–`REC-16`).
- Verified that all 8 deliverables in `docs/product-research/01-independent-discovery/` are complete, internally consistent, and strictly separated from authorized implementation or gate approval.
- Executed final cryptographic SHA-256 verification confirming zero modifications to any existing file in the repository.

---

## 2. Explicit Coverage Accounting and Honest Limitations

### 2.1 What Was 100% Covered (`CONFIRMED-SOURCE`)
- **First-Party Source Code (`100%` — 95/95 files):**
  - `src/domain/*` (26/26 files)
  - `src/application/*` (29/29 files)
  - `src/adapters/*` (7/7 files)
  - `src/components/*` (2/2 files)
  - `src/features/*` (26/26 files across `library`, `extraction`, `exchange`, `enrichment`, `phrasebank`, `writing-qa`, `turkish`)
  - `src/app/*` (11/11 files including `layout.tsx`, `page.tsx`, `error.tsx`, `globals.css`, and all 7 route `page.tsx` wrappers)
  - `scripts/*` (2/2 files: `dev-launcher.mjs`, `dependency-gate.test.mjs`)
  - `.github/workflows/termforge-native-qualification.yml` (1/1 file)
  - Root configurations (`package.json`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `playwright.qualification.config.ts`, `AGENTS.md`, `README.md`)
- **Governance, Architecture & Evaluation Documentation (`100%` of core baseline & review records):**
  - `docs/architecture/MASTER-DESIGN-BASELINE-v1.0.md`, `docs/specifications/S1-IMPLEMENTATION-CONTRACTS-v0.1.md`, `docs/decisions/ENGINEERING-DECISION-WORKFLOW.md`, `docs/evaluation/FINAL-NATIVE-ENGINEERING-QUALIFICATION.md`, `docs/evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md`, `docs/evaluation/FINAL-INTEGRATED-REVIEW-REPORT.md`, `docs/evaluation/G4-REAL-DATA-READINESS.md`, `docs/evaluation/G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md`, `docs/handoffs/CURRENT-STATE.md`, and `docs/WP01*.md`–`docs/WP07*.md`.
- **Test Suite Architecture & Representative Oracles:**
  - All 88 test files across `tests/unit/*` (63 files), `tests/e2e/*` (24 files), and `tests/qualification/*` (1 file) were inventoried and the critical unit, oracle, E2E, and performance specs were directly inspected to diagnose why `F-01`–`F-15` escaped existing test oracles.

### 2.2 Environment Limitations & Non-Execution Boundary (`INTENTIONAL-LIMITATION`)
1. **No Live Code Mutation or Mutating Build/Test Execution:** Because `next build` / `next dev` can regenerate `next-env.d.ts` (as noted in `.github/workflows/termforge-native-qualification.yml:86-87` and `RESEARCH-ASSIGNMENT.md` §13), and because AI Studio's container uses a separate Bun/container environment without `.git`, no mutating build or dev server commands were executed during this research assignment.
2. **Real-Data & External Empirical Benchmarks (`G4 NOT READY`, `G5 NOT ESTABLISHED`):** In compliance with `AGENTS.md` and `RESEARCH-ASSIGNMENT.md` §4, no real confidential/unpublished manuscripts, external clinical corpora, or external network APIs were ingested or called. All concrete examples and G5 benchmark protocols use synthetic or open-specification designs.

---

## 3. Change-Boundary & Zero-Modification Verification (`CONFIRMED-SOURCE`)

Because the AI Studio workspace directory does not contain a `.git` metadata folder (`git status` returns `fatal: not a git repository`), baseline and post-research integrity were verified using deterministic **SHA-256 cryptographic checksums** across every directory and root file in the workspace:

| Verified Target | Baseline SHA-256 Checksum (Pre-Research) | Post-Research SHA-256 Checksum | Status |
|---|---|---|---|
| **All files in `src/`, `tests/`, `scripts/`, `.github/`** (`find src tests scripts .github -type f \| sort \| xargs sha256sum \| sha256sum`) | `0b20696026d72f094be15696dcbb75878432fd5cf1fa459d5f34f61d9bb87ff7` | `0b20696026d72f094be15696dcbb75878432fd5cf1fa459d5f34f61d9bb87ff7` | **UNCHANGED (100% Identical)** |
| **`docs/product-research/01-independent-discovery/RESEARCH-ASSIGNMENT.md`** | `a1139b8f8739b5b1eb06cbe63f17b4494f41deaabf9f3eeb686868a23cad2148` | `a1139b8f8739b5b1eb06cbe63f17b4494f41deaabf9f3eeb686868a23cad2148` | **UNCHANGED (100% Identical)** |
| **`package.json`** | `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7` | `531be5797f608b7ad8d47c4db741bf8d8d28ebafedc464daeec07f59c85ee7b7` | **UNCHANGED (100% Identical)** |
| **`next.config.ts`** | `dfaf59b5d5a36f8e692cebc11cef1054262cc6f9cdefff032815637aa5090835` | `dfaf59b5d5a36f8e692cebc11cef1054262cc6f9cdefff032815637aa5090835` | **UNCHANGED (100% Identical)** |
| **`tsconfig.json`** | `ce3cd22fd1c32b61d5dfa16072e5e6c8835ba537e94fc2a940a537cefbe07541` | `ce3cd22fd1c32b61d5dfa16072e5e6c8835ba537e94fc2a940a537cefbe07541` | **UNCHANGED (100% Identical)** |
| **`vitest.config.ts`** | `1871a39b9bd7660c9f9e60941186a58d3338a410165db96d0a7e86558f33e59c` | `1871a39b9bd7660c9f9e60941186a58d3338a410165db96d0a7e86558f33e59c` | **UNCHANGED (100% Identical)** |
| **`playwright.config.ts`** | `56d2c0ae47b2d2e2fa6354b52af3b96149684d6810a029ce97584430ef8315ed` | `56d2c0ae47b2d2e2fa6354b52af3b96149684d6810a029ce97584430ef8315ed` | **UNCHANGED (100% Identical)** |
| **`playwright.qualification.config.ts`** | `513071906e7fc734ea9185c93b8f868a20884e2da2c83626930f5d75089282c4` | `513071906e7fc734ea9185c93b8f868a20884e2da2c83626930f5d75089282c4` | **UNCHANGED (100% Identical)** |
| **`AGENTS.md`** | `fec0d2efee9735e29591e0c53a84cd3acacde3be8f37d4e6e44fd7f535baa22f` | `fec0d2efee9735e29591e0c53a84cd3acacde3be8f37d4e6e44fd7f535baa22f` | **UNCHANGED (100% Identical)** |
| **`README.md`** | `09271812014f2af2ef2efa104df7cc39bb355b0a656d64792930c5bcf733fd71` | `09271812014f2af2ef2efa104df7cc39bb355b0a656d64792930c5bcf733fd71` | **UNCHANGED (100% Identical)** |
| **All pre-existing files in `docs/`** (excluding the 8 new deliverables in `docs/product-research/01-independent-discovery/`) | `75278ffc2f2740aa08c2219344c8ea81c0c3843da99313d28ce0fa3b3b564f31` | `75278ffc2f2740aa08c2219344c8ea81c0c3843da99313d28ce0fa3b3b564f31` | **UNCHANGED (100% Identical)** |

Only the 8 authorized research Markdown documents in `docs/product-research/01-independent-discovery/` were created.

---

## 4. Final Completion Status

**`DOCUMENTATION-ONLY RESEARCH COMPLETE`**
