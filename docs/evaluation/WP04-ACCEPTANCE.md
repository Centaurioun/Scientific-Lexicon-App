# WP04 Acceptance, Source/Provider Qualification Roadmap & Closure Handoff (`F1–F11`)

- **Date:** `2026-11-30`
- **Work Package:** `docs/WP04_SOURCE_ENRICHMENT_AI.md` (`F1–F11`) & `docs/handoffs/WP03-CLOSE-WP04-START.md`
- **Design Specification:** `docs/superpowers/specs/2026-11-27-wp04-source-enrichment-ai-design.md`
- **Starting Baseline Preserved:** `e9f91a3b816b999599f19172cdcd84fd9f9cda23` (WP03 native `173/173` tests PASS in GitHub Actions run `46058256556`; engineering acceptance `CONDITIONAL` pending targeted `H1–H3` transition hardening)
- **Canonical Lockfile & Dependencies Preserved:** Exact `15` direct dependencies (`5` runtime + `10` devDependencies) unchanged in `package.json`; canonical npm `package-lock.json` SHA-256 `0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033` untouched on GitHub (omitted in AI Studio Bun container, never fabricated locally).
- **Verdict:** **`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**
- **Unchanged Gate Boundaries:**
  - `G2 Starter & Architecture Baseline`: **ACCEPTED** (preserved)
  - `WP01 Complete Core Application`: **ACCEPTED** (bounded synthetic scope)
  - `WP02 Scientific Intelligence`: **ACCEPTED** (bounded synthetic scope; `D3 DOCX BLOCKED—CONDITIONAL EXCLUDED`)
  - `WP03 Data Operations`: Native `173/173` PASS at `e9f91a3b816b999599f19172cdcd84fd9f9cda23`; `H1–H3` local hardening gate satisfied (`F1`), combined native CI rerun **PENDING**
  - `G4 Real-Data Readiness`: **`NOT READY`**
  - `G5 Scientific Accuracy`: **`NOT ESTABLISHED`**
  - `G6 Release Approval`: **`NOT APPROVED`**
  - `WP05 Boundary`: **STOPPED STRICTLY BEFORE WP05** (zero phrasebank, TBX, TMX, writing assistant, or Turkish NLP features added)

---

## 1. `F1–F11` Task Status Matrix

| Task | Scope | Status | Evidence / Boundary |
|---|---|---|---|
| **F1 (`H1–H3`)** | WP03 transition hardening (`H1` proposal-bound pre-commit backup gate, `H2` lossless review-intent digest + async lifecycle controller + BroadcastChannel removal + `ExportWorkspace` sequence guard, `H3` doc errata) | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(Local Gate `CLOSED—VERIFIED`; independent native CI rerun pending)* | `docs/evaluation/WP03-TRANSITION-HARDENING.md`, `tests/unit/h1-h2-data-operations-hardening.test.ts` (`4/4` PASS), updated `tests/e2e/s3-data-operations.spec.ts`, live headless Chromium H1+H2 walkthrough PASS. |
| **F2** | Missing-field & enrichment task discovery (`missing-tr`, `missing-en`, `unspecified-role`, `undetermined-language`, `candidate-review`), deterministic UTF-16 ordering, `<= 50` targets per task, absence = open scope not error | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/application/enrichment-tasks.ts`, `tests/unit/enrichment-tasks.test.ts` (`4/4` PASS). |
| **F3** | Bounded offline synthetic source registry & adapter (`synth-bilingual-lexicon-v1` enabled offline; 8 conditional external sources registered as metadata-only `disabled` with `rightsVerified: false`) | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/domain/source-registry.ts`, `src/adapters/sources/synthetic-source-adapter.ts`, `tests/unit/source-adapter.test.ts` (`3/3` PASS). |
| **F4** | Standardized `ReviewTaskPacket v1` (`<= 50` targets, `<= 3` slots, `<= 256 KiB`, `contextMode: 'none' | 'explicit-scoped-note'` default `'none'`, max `4096` UTF-16 chars, canonical SHA-256 `taskDigest`, explicit synthetic-only consent gate) | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/domain/review-exchange.ts`, `tests/unit/review-packet.test.ts` (`3/3` PASS). |
| **F5** | Structured `ReviewResponse v1` verification & deterministic local synthetic simulator (`<= 256 KiB` pre-read rejection, JSON depth `<= 16`, `<= 100` suggestions, `<= 32` evidence refs, allowlisted synthetic digests only, strict `taskId`/`taskDigest`/`slotId` binding, canceled async file-read guard) | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/domain/review-exchange.ts`, `src/application/review-response.ts`, `tests/unit/review-response.test.ts` (`3/3` PASS). |
| **F6** | Blind-slot comparison engine (exact UTF-16 grouping, slot vote tally strictly separated from `evidenceValidity`, `canAutoAccept: false`, explicit disclosure that slot independence & provider claims are self-reported/unauthenticated, consensus != scientific truth) | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/domain/review-comparison.ts`, `tests/unit/review-comparison.test.ts` (`3/3` PASS). |
| **F7** | Explicit additive enrichment proposal planner (`addExpression` only, `<= 250` ops, canonical v1 `kind: "manual"`, `source: null`, zero verification assertions), H1/H2 pre-commit backup proof + review-intent guard, `Cancel proposal`, separate Non-Canonical Session Evidence Report | **`CLOSED—VERIFIED`** *(Local unit/build/browser PASS; native CI pending)* | `src/application/enrichment-planner.ts`, `src/domain/review-guard.ts`, `tests/unit/enrichment-planner.test.ts` (`2/2` PASS). |
| **F8** | Working browser-local `/enrichment` workspace linked from `/exchange` (preserving `/` WP01 `shell.spec.ts` nav invariant), pagination (`25/page`), `RevisionReconciliationController` + `subscribeRevision` freshness handling, strict G4/G5 synthetic notices | **`CLOSED—VERIFIED`** *(Local build + live Chromium walkthrough PASS; native CI pending)* | `src/app/enrichment/page.tsx`, `src/features/enrichment/enrichment-controller.ts`, `src/features/enrichment/EnrichmentWorkspace.tsx`, `src/features/exchange/ExportWorkspace.tsx`. |
| **F9** | Privacy, adversarial input (`<script>`, `__proto__`, `> 256 KiB`, deep nesting, arbitrary unallowlisted upload), race/cancellation, CAS conflict, sentinel non-persistence, and empty-context backup/restore drill | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(Unit + live Chromium drill PASS; native GitHub Actions `s4-enrichment-review.spec.ts` pending)* | `tests/unit/wp04-privacy-recovery.test.ts` (`4/4` PASS), `tests/e2e/s4-enrichment-review.spec.ts`, live headless Chromium walkthrough + backup grep + empty-context restore PASS. |
| **F10** | External source, AI provider, legal rights, secret placement, provenance, schema v2, and optional G5 evaluation qualification roadmap | **`CLOSED—VERIFIED`** *(Documentation & boundary specification complete; live connectors remain `BLOCKED—CONDITIONAL EXCLUDED`)* | Section 7 of this report (`docs/evaluation/WP04-ACCEPTANCE.md`). |
| **F11** | Integrated acceptance, ledger, handoff documentation & stop-before-WP05 boundary | **`IMPLEMENTED—VERIFICATION BLOCKED`** *(All deliverables complete locally; independent native CI qualification pending)* | `docs/evaluation/WP04-ACCEPTANCE.md`, `docs/evaluation/WP03-TRANSITION-HARDENING.md`, `docs/handoffs/WP04-IMPLEMENTATION-LEDGER.md`, `docs/handoffs/CURRENT-STATE.md`, `docs/README.md`. |
| **Excluded Gates** | `D3 DOCX`, live remote source connectors (`MeSH`, `SPECIALIST`, `OBO`, `UMLS`, `PubTator 3`, `TDK`, `TÜBA`, `TBT`), external LLM API calls, real user data (`G4`), scientific accuracy (`G5`), release (`G6`) | **`BLOCKED—CONDITIONAL EXCLUDED` / `OPEN—MANDATORY`** | Strictly disabled/excluded by design and enforced in code (`source-registry.ts`, `review-response.ts`, UI banners). |

---

## 2. Exact Verification Evidence, Commands, Exit Codes & Environment Blockers

### 2.1 Local AI Studio Verification (Executed After Final Code Edits)

| Command / Tool | Exit Code | Result & Exact Counts |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | `0` | **`PASS`** — `0` TypeScript errors across `src/` and `tests/`. |
| `npm run test` (`vitest run`) | `0` | **`PASS`** — **`39` test files / `164` tests PASS** (`+8` new files / `+26` new tests added over WP03's `31` files / `138` tests baseline; all WP01–WP03 regressions preserved). |
| `next build` (`compile_applet`) | `0` | **`PASS`** — Production Next.js build succeeded cleanly (`/` `/library` `/extraction` `/exchange` `/enrichment`). |
| `npx playwright test --list` | `0` | **`PASS`** — **`20` E2E spec files / `30` tests** discovered (including hardened `s3-data-operations.spec.ts` and new `s4-enrichment-review.spec.ts`). |
| Live Headless Chromium (`playwright-cli --browser=chromium` against `http://127.0.0.1:3000`) | `0` | **`PASS`** — `0` console errors, `0` console warnings, `0` external HTTP requests across full `/`, `/exchange` (H1+H2), and `/enrichment` (F2–F9) walkthroughs, reload persistence check, backup boundary check, and empty-context restore. |

### 2.2 Breakdown of New WP04 Unit Tests (`8` files / `26` tests)
- `tests/unit/h1-h2-data-operations-hardening.test.ts`: `4` tests (`PASS`)
- `tests/unit/enrichment-tasks.test.ts`: `4` tests (`PASS`)
- `tests/unit/source-adapter.test.ts`: `3` tests (`PASS`)
- `tests/unit/review-packet.test.ts`: `3` tests (`PASS`)
- `tests/unit/review-response.test.ts`: `3` tests (`PASS`)
- `tests/unit/review-comparison.test.ts`: `3` tests (`PASS`)
- `tests/unit/enrichment-planner.test.ts`: `2` tests (`PASS`)
- `tests/unit/wp04-privacy-recovery.test.ts`: `4` tests (`PASS`)

### 2.3 Real Defects Caught & Fixed During Verification
1. **E2E Backup Locator & `blob:` Filter Drift (`tests/e2e/s4-enrichment-review.spec.ts`):** Pre-existing draft locators targeted non-existent BackupPanel button/label text and lacked `!r.startsWith('blob:')` in the network filter; aligned to the real `BackupPanel.tsx` UI (`Download complete backup`, `Select portable backup file`, `Confirm atomic restore`) and verified live in headless Chromium.
2. **Step 5 Async File-Read Race (`src/features/enrichment/enrichment-controller.ts`, `EnrichmentWorkspace.tsx`):** Moved `file.arrayBuffer()` and pre-read `> 256 KiB` size enforcement inside `EnrichmentSessionController.uploadSyntheticResponseFile(file)` so `sessionEpoch` and `responseGen` are captured prior to any `await` and canceled/late reads mutate zero state.
3. **Step 3 Scoped Context Note Wiping Step 2 `sourceLookup` (`src/features/enrichment/enrichment-controller.ts`):** Caught during Round 1 live headless Chromium screenshot inspection (`.playwright-cli/r1-enrichment-proposal.png`): editing Step 3's context mode/note invoked `invalidateExchangeAndPlan()`, which cleared Step 2's offline `sourceLookup`, causing Step 4 simulation to fall back to `sentetik-p53` (`evidenceValidity: 'none'`) instead of `tümör baskılayıcı p53` (`supported-by-allowlisted-source`). Fixed via TDD (`invalidatePacketAndDownstream()` preserves `sourceLookup` while invalidating downstream packet/responses/comparison/proposal/backup) and re-verified in Round 2 Chromium screenshot (`.playwright-cli/r2-enrichment-proposal.png`) and `wp04-privacy-recovery.test.ts`.

### 2.4 Recorded Environment Blockers (Honest Disclosure)
- **`npm run test:gate` in AI Studio Bun Container:** Exited with code `1` (`1 pass / 3 fail`: `authoritative package-lock.json is missing`). As documented in `AGENTS.md`, AI Studio's Bun container omits `package-lock.json`; the authoritative lockfile (`SHA-256 0fa57c7ce340084716277312ce7e6f7d1b36a134857fde6400c97c4629267033`) is preserved untouched in GitHub and was **not** fabricated locally.
- **Native GitHub Actions CI Runner (`.github/workflows/termforge-native-qualification.yml`):** Full Linux native `npm ci`, `npm run test:gate` (`4` tests), `npm run test` (`164` tests), and `npm run test:e2e` (`30` Playwright E2E specs) — **`198` total native CI tests** — has **not** executed yet and remains **PENDING** manual owner sync/push to GitHub. No native CI pass is claimed in this report.

---

## 3. Complete Changed Paths (`F1–F11`)

### Created
- `src/domain/review-guard.ts`
- `src/domain/source-registry.ts`
- `src/domain/review-exchange.ts`
- `src/domain/review-comparison.ts`
- `src/adapters/sources/synthetic-source-adapter.ts`
- `src/application/enrichment-tasks.ts`
- `src/application/review-response.ts`
- `src/application/enrichment-planner.ts`
- `src/features/exchange/data-operations-controller.ts`
- `src/features/enrichment/enrichment-controller.ts`
- `src/features/enrichment/EnrichmentWorkspace.tsx`
- `src/app/enrichment/page.tsx`
- `tests/unit/h1-h2-data-operations-hardening.test.ts`
- `tests/unit/enrichment-tasks.test.ts`
- `tests/unit/source-adapter.test.ts`
- `tests/unit/review-packet.test.ts`
- `tests/unit/review-response.test.ts`
- `tests/unit/review-comparison.test.ts`
- `tests/unit/enrichment-planner.test.ts`
- `tests/unit/wp04-privacy-recovery.test.ts`
- `tests/e2e/s4-enrichment-review.spec.ts`
- `docs/evaluation/WP03-TRANSITION-HARDENING.md`
- `docs/evaluation/WP04-ACCEPTANCE.md`
- `docs/handoffs/WP04-IMPLEMENTATION-LEDGER.md`

### Modified
- `src/features/exchange/DataOperationsPanel.tsx`
- `src/features/exchange/ExportWorkspace.tsx`
- `tests/e2e/s3-data-operations.spec.ts`
- `docs/evaluation/WP03-ACCEPTANCE.md` (`H3` erratum appended)
- `docs/evaluation/G4-REAL-DATA-READINESS.md` (`H3` clarification appended)
- `docs/handoffs/CURRENT-STATE.md` (superseding WP04 checkpoint appended)
- `docs/README.md` (superseding WP04 checkpoint appended)

### Verified Unchanged (Protected Baseline Files)
- `package.json` (`15` direct dependencies unchanged)
- `scripts/dev.mjs`, `next.config.ts` (`allowedDevOrigins` preserved)
- `src/domain/schema.ts` (canonical schema v1 unchanged)
- `src/domain/backup.ts` (`termforge-backup` v1 & `16 MiB` limit unchanged)
- `src/components/AppHeader.tsx` (WP01 `/` shell link invariant preserved)
- `.github/workflows/termforge-native-qualification.yml`

---

## 4. Transition Hardening Summary (`F1: H1–H3`) & Native CI Regression Requirements

Full root-cause details and H1–H3 evidence are recorded in `docs/evaluation/WP03-TRANSITION-HARDENING.md`. In summary:
- **`H1` (Proposal-Bound Pre-Commit Backup Gate):** Both `/exchange` (`DataOperationsSessionController`) and `/enrichment` (`EnrichmentSessionController`) require a validated `PreCommitBackupProof` bound to exact `proposalDigest`, `batchId`, `reviewIntentDigest`, `snapshotRevision`, and `backupDigest` (`<= 16 MiB`) before enabling acknowledgment or commit, enforced both in UI and fail-closed in controllers.
- **`H2` (Lossless Review-Intent & Async Lifecycle):** Lossless canonical review-intent digests cover every mapping and per-row/group decision; monotonic generation counters, React 19 StrictMode `remount()`/`unmount()`, synchronous `commitInFlightLock`, and `RevisionReconciliationController` govern all async flows; unnecessary `BroadcastChannel` removed from `DataOperationsPanel.tsx`; `ExportWorkspace.loadSnapshot` sequence-guarded.
- **`H3` (Doc Errata):** Appended provenance erratum to `WP03-ACCEPTANCE.md` and synthetic scale qualification clarification to `G4-REAL-DATA-READINESS.md`.
- **Native CI Regression Requirement:** Independent verification must pass both the hardened `tests/e2e/s3-data-operations.spec.ts` (including Batch 1 & Batch 2 H1/H2 negative assertions) and `tests/e2e/s4-enrichment-review.spec.ts` alongside all WP01–WP02 E2E suites.

---

## 5. Synthetic Source, `ReviewTaskPacket v1`, `ReviewResponse v1` & Proposal Contracts (`F2–F7`)

| Artifact / Stage | Hard Bounds & Schema Invariants | Fail-Closed Enforcement |
|---|---|---|
| **Offline Source Adapter (`synth-bilingual-lexicon-v1`)** | Exact case-sensitive surface matching (`p53` ≠ `P53`, `PD` homonym flagged ambiguous), `<= 100` candidates, `rightsVerified: false`, `verificationStatus: 'synthetic-unverified'`, non-clickable `synth://` URIs, zero HTTP/fetch | Unknown or disabled conditional source IDs (`nlm-mesh`, `nlm-specialist`, `obo-foundry`, `umls-metathesaurus`, `ncbi-pubtator3`, `tdk-turkce`, `tuba-bilim-terimleri`, `tbt-turkish-term-resource`) throw fail-closed before any lookup. |
| **`ReviewTaskPacket v1`** | `format: 'termforge-review-task-packet'`, `version: 1`, `1..50` target concepts, `1..3` blind slots, `<= 256 KiB` UTF-8, `contextMode: 'none' | 'explicit-scoped-note'` (default `'none'`, max `4096` UTF-16 chars), canonical SHA-256 `taskDigest`, `syntheticOnly: true` | Excludes unrelated concepts, retained manuscripts, extraction spans, and raw document bodies; download disabled until explicit synthetic consent checkbox is checked. |
| **`ReviewResponse v1`** | `format: 'termforge-review-response'`, `version: 1`, `<= 256 KiB` rejected **before** `arrayBuffer()`, JSON nesting depth `<= 16`, `<= 100` suggestions, `<= 32` evidence refs per suggestion, `allowedOperations: ['proposeExpression', 'no-change', 'abstain']`, strict `taskId`/`taskDigest`/`reviewerSlotId` match, one response per slot | Arbitrary unallowlisted external JSON uploads are rejected fail-closed under `G4 NOT READY`; prototype keys (`__proto__`, `constructor`, `prototype`), unknown keys (`.strict()`), malformed JSON, oversized files, duplicate slots, and out-of-scope target concept IDs are rejected with zero state corruption. |
| **Additive Proposal Plan (`F7`)** | `addExpression` only, `<= 250` ops per batch, canonical v1 provenance `{ kind: 'manual', source: null }`, `0` verification assertions, `reviewIntentDigest` bound to `taskId`, `taskDigest`, `baseLibraryRevision`, and sorted selected items | Refuses mutations (`edit`, `delete`, `merge`, `createConcept`), duplicate same-concept tuples, stale revisions, missing `PreCommitBackupProof`, unchecked acknowledgment, or unconfirmed freshness. Separate `termforge-non-canonical-evidence-*.json` export keeps ephemeral comparison/evidence out of canonical `LibrarySnapshot v1` and `termforge-backup v1`. |

---

## 6. Blind-Slot Comparison Semantics & Explicit Disclosures (`F6`)

- **Exact Grouping:** Proposals are grouped by exact `(targetConceptId, operation, text, language, role)` without case folding or Turkish diacritic normalization (`p53` ≠ `P53`, `ı` ≠ `i`).
- **Strict Separation of Tally vs Evidence Validity:**
  - `voteSummaryLabel` reports e.g. `3/3 synthetic-simulated slots` (explicitly labeled as synthetic-simulated when `syntheticSimulation: true`, with `Auto-accept: disabled` and `canAutoAccept: false`).
  - `evidenceValidity` is evaluated independently as `'supported-by-allowlisted-source'`, `'unverified-claim'`, or `'none'`. Unanimous `3/3` agreement citing an unverified or fabricated reference is explicitly flagged `unverified-claim` (`hasUnverifiedEvidenceClaim: true`), never upgraded to verified status.
- **Explicit Honesty Disclosures Rendered in Data & UI:**
  - Slot independence cannot be cryptographically verified for offline/manual files; claimed `provider`, `model`, and `version` fields are strictly `selfReportedUnauthenticated: true` and displayed as inert plain text (`DOM` text nodes only, zero HTML/link rendering).
  - Multi-slot agreement (`2/3` or `3/3`) is **not** scientific accuracy, clinical authority, or automatic approval (`G5 NOT ESTABLISHED`).

---

## 7. `F10` — External Source, Provider & Real-Data Qualification Roadmap & Evidence Boundary

All 8 external terminology sources remain **`BLOCKED—CONDITIONAL EXCLUDED`** (`enabled: false`, `rightsVerified: false`) in `src/domain/source-registry.ts`. None may be enabled until the following per-source qualification dossier and platform governance gates are independently reviewed and approved by the project owner.

### 7.1 Candidate External Source Qualification Dossiers

| Source ID | Resource | Rights, License & Attribution Gate | API / Offline Snapshot & Rate-Limit Gate | Data Minimization & Consent Gate |
|---|---|---|---|---|
| `nlm-mesh` | NLM Medical Subject Headings (MeSH) | Verify NLM terms of use, redistribution/caching permissions for offline RDF/XML/JSON snapshots, exact annual release pinning (e.g. `MeSH YYYY`), and required NLM attribution string. | Prefer verified offline static snapshot over live NLM SPARQL/REST queries; if live API ever authorized, enforce explicit timeout, retry budget, and rate-limit compliance. | Query only exact selected single term surface; never transmit manuscript sentences, patient data, or unpublished context. |
| `nlm-specialist` | NLM SPECIALIST Lexicon | Verify NLM/UMLS distribution terms for standalone SPECIALIST Lexicon files, exact release year, and attribution requirements. | Strong candidate for verified offline static dictionary pack (morphological/spelling variants) without runtime network calls. | Offline lookup only if packed; zero network transmission. |
| `obo-foundry` | Selected OBO Foundry Ontologies (e.g. GO, CHEBI, HP) | Verify per-ontology license individually (typically CC BY 4.0, but **never** assume uniform licensing across OBO); pin exact PURL + IRI version + release date + attribution per ontology. | Prefer pinned offline OBO/JSON extracts per approved ontology; reject unpinned live downloads. | Exact term/ID lookup only; no document text transfer. |
| `umls-metathesaurus` | UMLS Metathesaurus (Opt-In) | **High-restriction gate:** Requires individual user UTS license acceptance, per-source vocabulary restriction level checks (SNOMED CT, MedDRA, etc.), non-redistribution enforcement, and explicit opt-in boundary. | Never bundle in public/shared builds; requires authenticated user-controlled UTS API key via server-side proxy or user-local licensed extract, strictly honoring UTS rate limits. | Explicit per-session user consent; transmit single query string only; never cache restricted vocabularies outside authorized user storage. |
| `ncbi-pubtator3` | NCBI PubTator 3 Public Literature Annotations | Verify NCBI public-domain / publisher abstract reuse terms, BioC JSON attribution, and citation-only vs text-redistribution boundaries. | Enforce NCBI E-utilities / PubTator 3 request rate limits (<= 3 req/sec without API key), graceful 429 backoff, and clear availability fallback. | Transmit only single entity/term query or PMID; never transmit user manuscript text. |
| `tdk-turkce` | TDK Güncel Türkçe Sözlük / Terim Sözlükleri | **Mandatory legal check:** Verify current TDK copyright, scraping/API authorization, caching/redistribution restrictions, and required institutional attribution. **No unauthorized scraping.** | Only integrate via officially documented, permitted endpoint or licensed static release with version date; define offline/unavailable fallback. | Single Turkish term query only; explicit consent before any remote request. |
| `tuba-bilim-terimleri` | TÜBA Bilim Terimleri Sözlüğü | **Mandatory legal check:** Verify TÜBA publication/API/redistribution license, subject-area attribution, and edition/date provenance. **No unauthorized scraping.** | Only integrate via permitted API or authorized static dataset; pin release metadata. | Single term query only; zero manuscript context. |
| `tbt-turkish-term-resource` | TBT (Turkish Terminology Resource Candidate) | Identify exact authoritative owner, legal entity, open/restricted license text, and version provenance (currently unverified placeholder candidate). | Undefined until authoritative source specification & permitted access channel exist. | Strictly blocked until owner verifies provenance and license. |

### 7.2 AI Provider Terms, Secret Placement & Response Provenance Gates
- **Provider Terms & Privacy:** Before enabling any live LLM/AI provider (`G4`), verify contractual zero-data-retention / no-training terms, regional data-residency requirements, and explicit per-packet user consent UI showing the exact outbound JSON payload byte-for-byte.
- **Secret Placement:** API keys and credentials must **never** be stored in browser `localStorage`/`sessionStorage`, IndexedDB, URLs, or client-bundled `NEXT_PUBLIC_*` variables. Any future live connector requires a formally audited server-side proxy route or owner-controlled local bridge holding secrets outside browser storage, with strict domain allowlisting and request logging redaction.
- **External Response Provenance Gate:** For manual offline file exchange, provider/model/slot independence remains `selfReportedUnauthenticated: true`. If authenticated remote orchestration is ever introduced post-G4, TermForge must record transport-layer provenance (server-issued request nonce, provider response ID, timestamp, exact model identifier) separately from user-editable fields and still require explicit human approval (`canAutoAccept: false`).

### 7.3 Canonical Schema v2 / Durable Evidence Migration Decision Gate
- **Current Decision (`WP04`):** Canonical `LibrarySnapshot v1` (`src/domain/schema.ts`) and `termforge-backup v1` (`src/domain/backup.ts`) remain **unmodified**. Approved enrichment expressions commit solely as `{ kind: 'manual', source: null }` with zero verification assertions, while session source evidence and blind-slot comparison tallies export to a separate `termforge-non-canonical-evidence-*.json` artifact.
- **Future Schema v2 Gate:** Persisting external source URIs, release versions, or external review provenance inside IndexedDB/portable backups requires a formal **Schema v2 ADR** covering: (a) deterministic v1 -> v2 IndexedDB + backup migration with rollback testing, (b) backwards-compatible import validation, (c) explicit separation between external source citations and human-verified assertions, and (d) updated `MAX_BACKUP_FILE_BYTES` capacity evaluation against `G4` operational probes.

### 7.4 Optional Future Scientific Evaluation Protocol (`G5`)
- **Zero Fabricated Metrics:** WP04 makes **no** claim of translation accuracy, precision, recall, or domain validity (`G5 NOT ESTABLISHED`).
- **Protocol Requirements (Post-G4 Only):** Future `G5` evaluation must run on an authorized, de-identified domain corpus using blinded bilingual subject-matter experts (e.g., periodontology/biomedical specialists) comparing: (1) human baseline without enrichment, (2) offline verified-source lookup only, and (3) multi-slot review with evidence display—measuring exact-match adequacy, Turkish morphological/orthographic fidelity, homonym preservation (`PD`, `p53`/`P53`), hallucination rejection rate, and reviewer time-on-task with inter-annotator agreement (`κ`).

---

## 8. `F9` — Privacy, Adversarial Input & Recovery Drill Evidence + Instrumentation Limits

### 8.1 Verified Automated & Live Browser Drill Checks
- **Privacy & Sentinel Exclusion:** Verified across `tests/unit/wp04-privacy-recovery.test.ts`, `tests/e2e/s4-enrichment-review.spec.ts`, and live headless Chromium (`playwright-cli`):
  - Unrelated concepts (`SYNTH_UNRELATED_CONCEPT_SENTINEL`) and retained document bodies (`SYNTH_MANUSCRIPT_BODY_SENTINEL`) are absent from `ReviewTaskPacket v1`.
  - Explicit scoped context note sentinel (`SENTINEL_WP04_LIVE_CLI_DO_NOT_PERSIST`) appears **only** in the explicit in-memory/downloaded packet when user opts into `explicit-scoped-note`, and is verified absent from `localStorage`, `sessionStorage`, `location.href`, IndexedDB after reload, and post-enrichment canonical `termforge-backup v1` JSON.
  - Ephemeral `synthetic-local-simulator` metadata is absent from canonical backups and cleared on reload and `clearSession()`.
- **Adversarial & Malformed Inputs:** Verified fail-closed rejection with zero state mutation or code execution for:
  - Arbitrary unallowlisted external JSON uploads containing `<script>window.__xss=1</script>` (`window.__xss` confirmed `false`).
  - Prototype pollution payloads (`__proto__`, `constructor`), deep JSON nesting (`> 16` levels), oversized files (`> 256 KiB` rejected **before** calling `file.arrayBuffer()`), mismatched `taskDigest`, duplicate slot submissions, and out-of-scope target concept IDs.
- **Concurrency, Cancellation & Recovery:**
  - Canceled async file read (`clearSession()` mid-`arrayBuffer()`) mutates zero state.
  - `setTaskKindFilter` changing `activeTaskKind` invalidates downstream packet/plan; `setContextMode`/`setExplicitContextNote` invalidates downstream packet/plan while preserving Step 2 `sourceLookup`.
  - `Cancel proposal` clears proposal & backup proof while preserving comparison and leaving library revision unchanged.
  - Synchronous duplicate `approveAndApplyCommit()` clicks execute `applyBatch` exactly once.
  - Stale CAS commit (concurrent revision bump) fails closed, reloads authoritative state, and preserves newer committed data.
  - Post-enrichment canonical `termforge-backup v1` (`Rev 2`, containing `tümör baskılayıcı p53`) restores atomically into an independent empty browser context with exact expression parity.
  - Zero remote HTTP/fetch requests observed (`0` external requests in Playwright network listener; `globalThis.fetch` spy uncalled in unit tests).

### 8.2 Explicit Instrumentation Limits Disclosure
- **Not a Formal Certification:** These unit, E2E, and live Chromium checks are bounded software verification drills within synthetic fixtures. They do **not** constitute an independent security audit, formal privacy certification, GDPR/HIPAA compliance sign-off, or OS/browser forensic guarantee.
- **Browser Download & Filesystem Boundary:** As disclosed in the UI and `H1`, browser download initiation (`<a download>` / Blob URL) cannot verify whether the user actually saved, retained, or backed up the file on external disk.
- **Manual External Exchange Boundary:** Once a user downloads a `ReviewTaskPacket v1` JSON file and carries it outside TermForge, TermForge has zero technical control over external tools, clipboard managers, OS temp files, or third-party AI services.

---

## 9. Residual Risks, Verdict & Next Exact Task

### Residual Risks
1. **Pending Independent Native CI Run:** Combined `H1–H3 + WP04` changes (`198` tests across unit, dependency gate, and Playwright E2E) have been verified locally in AI Studio (unit/typecheck/build/live Chromium) but have not yet executed in GitHub Actions Linux native CI (`npm ci` + `package-lock.json` gate + full 30-spec Playwright suite).
2. **External Source & Real-Data Gates Remain Closed:** All 8 real terminology sources, live AI APIs, DOCX ingestion (`D3`), real terminology (`G4`), scientific evaluation (`G5`), and production release (`G6`) remain blocked pending separate qualification and owner approval.
3. **Browser-Local Storage Durability:** IndexedDB remains origin-isolated and subject to browser eviction; `16 MiB` canonical backup ceiling remains binding (50k-expression libraries fail closed on backup until a future G4 backup/streaming ADR).

### Verdict
**`IMPLEMENTED — INDEPENDENT QUALIFICATION PENDING`**

### Next Exact Task
1. Owner manually syncs/pushes these local WP04 (`F1–F11`) changes to the GitHub repository (preserving the canonical `package-lock.json` on GitHub).
2. Execute `.github/workflows/termforge-native-qualification.yml` on GitHub Actions to run native Linux `npm ci`, `npm run test:gate` (`4` tests), `npm run typecheck`, `npm run test` (`164` tests), `npm run build`, and `npm run test:e2e` (`30` tests across `20` specs, including `s3-data-operations.spec.ts` and `s4-enrichment-review.spec.ts`).
3. Perform independent engineering qualification review on the native CI artifacts before issuing final WP03 H1–H3 closure and WP04 acceptance. **Stop strictly before WP05.**

## Independent native result addendum — 2026-12-01
Run 46518787729 at `c0bf5e070e13660627771e150b039bcd407a70de`: 199/200 native PASS including two production observations, S4 E2E timeout, overall FAILURE. [Qualification](WP04-FINAL-QUALIFICATION.md) supersedes pending native status only; conditional P1 remediation before WP05. Historical self-review preserved. No independent acceptance yet.
