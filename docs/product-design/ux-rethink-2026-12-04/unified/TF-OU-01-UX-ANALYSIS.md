# TF-OU-01 — Owner usability analysis and design decisions

Date: 2026-12-05. Status: DESIGN ANALYSIS / OWNER PRE-APPROVED FOR BOUNDED IMPLEMENTATION; NO PRODUCT CODE IMPLEMENTED.
Companion: [TF-OU-01 implementation plan](TF-OU-01-IMPLEMENTATION-PLAN.md).
Authority: [Owner usability brief](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/45213be42433d6cd3b0848174f7c56481b673fa4/docs/product-design/ux-rethink-2026-12-04/unified/OWNER-USABILITY-01.md) and [complete continuation handoff, including Appendix A](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/45213be42433d6cd3b0848174f7c56481b673fa4/docs/handoffs/CHATGPT-CONTINUATION-2026-12-05-TF-OU-01.md). The brief remains the requirement authority; this document explains implementation decisions and does not reopen settled architecture.

## 1. Evidence and problem statement

The Owner supplied two transcriptions of the same approximately 34-minute walkthrough, not two independent sessions. The second full transcript and earlier assistant reconciliation were examined again alongside the authoritative brief and exact GitHub source. The main complaint is not visual polish: the application exposes internal engineering concepts before the scientific task, obscures document entry, duplicates navigation and presents ambiguous operational state. The Owner is a scientific researcher/editor; the UI must answer what to do, where to do it, what happened, and what the result means.

Evidence taxonomy: O = Owner-observed historical behavior; S = source-verified at the pinned active head (application source identical to baseline main); H = historical native evidence; P = proposal; U = unresolved runtime evidence. The 20 historical screenshots were described in the prior handoff, not independently re-inspected here. Exact AI Studio preview SHA is unverified, so no inference that every historical screenshot matches current main. The loss of the previous chat turn from the visible history is Owner-reported, not a diagnosed ChatGPT defect. No raw transcripts, screenshots, private manuscripts, credentials or source data are reproduced in Git.

Baseline: main 7d56063dbb6dc079572bd4da251d4c82a304efbd; tree 759a3d70e21051ddc925c4091f0958567ab3e5a7; working branch ux/tf-owner-usability-01 at 45213be42433d6cd3b0848174f7c56481b673fa4, three docs-only commits ahead before publication. [Native run 47455099636](https://github.com/Centaurioun/Scientific-Lexicon-App/actions/runs/47455099636) is exact baseline evidence: 104 unit files, 432 units, 66 native E2E, 2 production performance tests, 4 dependency checks, typecheck/build/install/audit/integrity all successful. No new test run in this analysis. UXP-00–07 are merged; NEW-01 and further CodeScene work are not in scope.

| Finding | Evidence | Decision |
|---|---|---|
| A1 Duplicate and inconsistent names, Home links to Turkish Tools and Source Enrichment | O; S: src/components/AppHeader.tsx, src/app/page.tsx | Single destination vocabulary; task verbs on Home; preserve routes/guards |
| B1 Search returns workspace, settings, Phrasebank, Discover and document metadata | O; S: src/features/global-search/global-search-engine.ts, GlobalSearchProvider.tsx | Restrict candidate construction to saved Lexicon, not just visible filtering; preserve typed navigation internally |
| C1 Turkish-only page locale defaults to tr; global shell English | O; S: src/features/turkish/TurkishWorkspace.tsx, src/app/layout.tsx | Shared typed locale, EN default; UI language independent of input and stored terms |
| D1 Technical setup precedes task; empty graph and internal labels confuse | O; brief; current Discover/Library controllers retained | Document first, compact register and meaningful inspector, advanced disclosure |
| E1 Manuscript file picker not discoverable because there is no manuscript picker | O; S: src/features/writing-qa/WritingQaWorkspace.tsx (portable policy JSON file input only) | Real supported local test input through existing bounded reader/controller; not fake upload or G4 opening |
| E2 Pair comparison, editorial controls and Turkish suffix options unclear | O; S: WritingQaWorkspace, TurkishWorkspace | Explain advisory meaning and examples, separate source/target and demo/saved scope |
| F1 Data tasks scroll rather than switch | O; S: src/features/exchange/ExportWorkspace.tsx anchor links and mounted BackupPanel | Actual five task views with preserved staged state and freshness |
| G1 General not default; cross-category links duplicate navigation; search preference read-only | O; S: src/features/settings/SettingsWorkspace.tsx, SettingsInformationPanel.tsx | General first; remove reciprocal/duplicate links; shared real session toggle |
| G2 Model installed yet Setup Local Model shown | O; S: GlobalSearchProvider checks runtime and compatible document scope, SettingsInformationPanel chooses generic setup CTA; U: actual installation/runtime/index/query | Derive truthful readiness from observed prerequisite state, not assumption of successful load; reproduce before any bug-specific fix |

## 2. Brainstorming — alternatives and decision

A. Copy-only patch: cheapest, preserves code, but cannot fix search candidate scope, absent manuscript input, global localization, actual task switching or readiness consistency. Reject.
B. Integrated interaction correction atop existing unified left rail and modular monolith: keep canonical contracts and feature controllers; use shared locale/help/navigation vocabulary and real existing actions. Separate risky behavior changes into focused blocks. Choose.
C. Wholesale redesign or new scientific engine: high regression cost, repeats approved design work, risks data/privacy and exact scientific identity; reject.
D. A new mandatory onboarding wizard or semantic-only mode: may make setup appear simple but would block lexical use and create unapproved behavior. Reject. Show state-based next steps, not a forced sequence.

The Owner has pre-approved routine design and implementation choices and delegated block sizing; no further repetitive design approval gate is needed. This does not authorize changing security, scientific acceptance, real-data or release gates. Specific engineering contracts below are Architect decisions, not verbatim Owner quotations.

## 3. Common interaction language

Retain persistent left navigation and current URLs. Use one visible name per destination:

| Route | EN | TR |
|---|---|---|
| / | Home | Ana Sayfa |
| /extraction | Discover | Terim Keşfi |
| /library | Lexicon | Terim Sözlüğü |
| /enrichment | Terminology Review | Terim İnceleme |
| /writing-qa | Manuscript & Translation Review | Makale ve Çeviri İnceleme |
| /phrasebank | Phrasebank | Akademik İfadeler |
| /turkish | Turkish Word Analysis | Türkçe Sözcük Analizi |
| /exchange | Data Management | Veri Yönetimi |
| /settings | Settings | Ayarlar |

Home actions: Find scientific terms → Start analysis (EN/TR/mixed); Manage your terminology → Manage terminology; Review terminology → Review terms; Check manuscript and Compare translations → correct mode on the same route with guard; meaningful Phrasebank/data entry only. Remove separate Turkish analysis shortcut next to Discover. No redundant header or Settings-category links; contextual next steps permitted only when genuinely required. Preserve route identity, access, keyboard focus, and unsaved-state confirmation; do not replace guarded transitions with raw links.

Plain user language, technical details on demand: Load sample text rather than Load Synthetic Markdown Fixture; Load sample English–Turkish text pair; Saved terminology rather than Canonical Terminology; Keep the search index on this device rather than Persist Approved Vectors; Check indexable terms rather than Check Eligible Records; Semantic assistance rather than Local RRF; Word form found in text rather than Observed Surface; Export CSV rather than Download CSV Export; Editorial rules rather than WP05. Internal codes and revisions remain available under Details/Diagnostics. Do not call every saved term approved, equate missing translation with an error, or hide test-only restrictions under euphemistic copy.

Shared contextual help: concise purpose, effect, example and caveat where needed; keyboard focus, mouse hover, click/touch and Escape, accessible descriptions and non-color statuses. Ordinary obvious actions need no repeated icon. Critical consent, destructive consequences, limits and errors remain visible, not tooltip-only.

## 4. Scientific workflow decisions

**B — Search:** empty query invites a term, never navigation defaults. Distinguish loading/unavailable storage, known empty library and no matching terms. Only saved concepts and expressions, reviewed/saved variants and abbreviations and existing supported definition/context matching; retain archived handling only explicitly and truthfully. Exact case/symbol identity takes priority; optional lexical/dense RRF remains advisory and uses compatible current Lexicon vectors only. Narrow before ranking/paging; never allow unrelated candidates to alter counts or ranks. No query history, raw query persistence or external transfer. Ctrl/Cmd+K and validated concept/expression intent must remain. Internal settings/route intents still needed for guarded navigation, not searchable items. Related results are not synonyms or permission to merge. Example: periodontitis vs gingivitis; CD4+ vs CD4; Co vs CO.

**C — Localization:** root shared UI locale, English default, explicit non-sensitive preference persistence, same EN/TR catalogs for labels, dialogs, help, statuses, errors and accessible names. Stable provider/controller identity, html lang updated, no remount/reload. Document language EN/TR/mixed, terminology expression language and UI language independent. Do not translate user strings, source offsets, digests, IDs or scientific notation. Present safe localized error messages by typed reason when available; never leak raw sensitive diagnostics. Preserve exact consent payload and required confirmation tokens; do not translate machine protocol strings. No new i18n dependency.

**D — Discover:** paste or supported TXT/MD test file, explicit document language and Find scientific terms first; sample optional; advanced grammar, ranking and limits progressively disclosed without changing defaults. Same run for Research/Reading, same selection/evidence, explicit preview/save, source retention off by default. Reject unsupported files, retain exact offsets; no automatic processing/approval. Lexicon compact register and selected concept inspector: meanings, translations, variants, relations, review status and evidence. Empty graph explains why, controls depend on selected valid record. Missing information is not false information. Terminology Review exposes existing supported incomplete-field objectives only; possible duplicate/relations may point to existing Lexicon workflow if appropriate, never invent whole-library tasks. Preserve max50 synthetic review, selection, objective-change invalidation, explicit packet consent and commit safeguards.

**E — Manuscript and translation:** task switch first; primary paste/file entry above secondary settings; optional sample alongside, distinct saved vs temporary example terminology. Existing QA controller has setMode, setFormat, setSourceLanguage, setTargetLanguage, setSingleText, setPairedSegments; existing portable policy JSON input is not document intake. Reuse local bounded TXT/MD decoding and existing invalidation, with strict QA-specific bounds and supported test scope. No DOCX/PDF or arbitrary real manuscript enablement. If file eligibility cannot be enforced safely, keep explicit disabled affordance/reason and report blocker, not fake success. Source/target each labeled and language explicit; alignment suggestion → human review of pairs/unmatched passages → terminology consistency check; no automatic translation, rewrite or quality score. Explain protected notation (p53/P53, CD4+/CD4), variant consistency, configured editorial preferences and repeated academic phrases. Phrasebank retains independent saved and example sources, phrases/collocations/editorial rules and explicit save vs export; no duplicate workspaces. Turkish Word Analysis remains specialist: exact match vs suffix hypothesis vs unknown surface; periodontitisin → possible periodontitis + -in only under reviewed classification and supported rules. No English-only tools for symmetry, full morphological analyzer or automatic root acceptance.

**F — Data:** actual Import (default), Export, Backup, Restore, Data quality views; one active visible and accessible task, stable mounted controllers/hidden panels or lifted state. No scrolling disguised as task switching. Import uses controlled synthetic CSV/TSV only, map → preview → explicit approval, <=250 operations per atomic batch, backup and drift/partial progress. Readable export is not backup. Independent Lexicon and Phrasebank backup; bundle inspection/extraction, no combined destructive restore. Preserve generation/revision and restore selection proof: returning to tab retains valid staged work but mutation, new file or invalid proof disables action. No execution on tab change. Existing BackupPanel owns shared backup/restore state; split presentation, not the transaction owner.

## 5. Settings: operational truth, not marketing

General is default, honoring explicit deep-link intent. Keep seven categories: General, Local Models, Semantic Index, AI Connections, Search Preferences, Privacy & Storage, Advanced Diagnostics. Local Models owns install, verify, load/unload, test, remove and retry; Semantic Index owns inventory check, build/update, retry/cancel, opt-in persistence and confirmed derived-cache clear; Search Preferences owns session search choice; Privacy reports actual retention and consent, not duplicate cache controls. Remove Manage Semantic Index, Manage Local Models, Manage derived cache and generic setup buttons. Informative next-action text names the owning category; no duplicate navigation.

EmbeddingGemma 2 (not Gemini Embedding 2 or NVIDIA), pinned Q4 model approximately 197.15 MiB, local browser cache or authorized loopback source. User journey: install/verify files → load runtime (actual WebGPU/WASM/none) → optional technical smoke test → check/build compatible index → explicitly select semantic assistance and search. Diagnostic success is not scientific validation and must not become an invented prerequisite. Installation, runtime, index, requested method and actual execution are independent facts. Explain why index exists: prepares numerical representations of saved terminology for related-term retrieval. Clear index does not delete saved terminology. No auto-download, load, build or inference on opening/settings/locale change; no external calls by implication.

Source evidence: GlobalSearchProvider currently derives semanticAvailable from runtime ready and active retrieval-document scope/backend; it already exposes setSemanticOptIn, reconciles on opt-in, cancels ephemeral query and disables on unavailable. SemanticIndexState has per-collection counters (lexiconConcepts, lexiconExpressions, Phrasebank, Discover), lastLibraryGeneration/revision, active space/scope and error metadata. settings-index-presentation currently uses durableTotals; aggregate coverage is insufficient evidence for term-only search. Propose one shared, pure, typed readiness derivation using verified install, runtime, compatible full space/profile, current Lexicon generation/revision/inventory and actual valid records; not a second index or model. Check actual coordinator semantics before treating counts as fresh. No availability solely from a non-null scope, zero-initialized counters or unrelated vectors.

| State | Search behavior / message |
|---|---|
| Files absent/unverified | Exact/lexical; install or verify files |
| Files installed, runtime unloaded | Exact/lexical; load model, no reinstall CTA |
| Runtime loading/error/backend none | Explain actual pending/failure; lexical remains |
| Inventory unknown/checking/unavailable | State unknown/checking/error, never 0/0 as empty |
| Known empty eligible Lexicon | No eligible saved terms; lexical available; no fake ready |
| Eligible terms, no compatible valid indexed terms | Build/update index, no semantic opt-in |
| Partial compatible fresh index | Allow only if real retrieval contract supports valid subset; label limited coverage; otherwise disable with reason |
| Fresh compatible indexed Lexicon | Optional shared session opt-in; exact/lexical still default |
| Stale generation/revision/space/backend or index failure | Cancel/clear obsolete query, drop invalid opt-in, show precise reason; preserve lexical |
| Inference pending/fails or query superseded | Actual per-query method/fallback, no stale result or false semantic success |

Use one session toggle in Settings and header search; no persisted search preference, semantic-only mode, auto-enablement, automatic query on opening or network traffic. Existing full model-space compatibility and per-query fallback apply. Actual user-reported model problem remains undiagnosed until reproduced from safe operational metadata; do not claim bug fixed from proposed UI. External AI configured vs authorized vs reachable distinct, secrets RAM-only.

## 6. Non-negotiable boundaries and acceptance

Preserve canonical v2 and frozen v1, identity and provenance, exact Unicode/UTF-16 spans, protected scientific case/symbols, explicit preview/digest/approval/CAS, <=250 actual operations per atomic batch, backup and partial progress, stale guards, independent Phrasebank and session data, explicit source retention and outbound consent, model pin/space and paid endpoint retired. No schema, dependency, lockfile, CI or gate changes. G1 DOCX/PDF unqualified; GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED=false; combinedCrossStoreDestructiveRestoreEnabled=false; G4 NOT READY, G5 NOT ESTABLISHED, G6 NOT APPROVED. NEW-01 remains separate; no CodeScene optimization, new model, external agent integration or broad redesign.

Acceptance requires behavior, not screenshots alone or test count: all nine routes EN/TR, parity and accessible help/consent, no reset of active run/draft/selection/credentials, term-only search and exact notation, genuine guarded target navigation, explicit supported input and rejection cases, real data tabs and stale approval invalidation, shared session preference and model/index failure/fallback, no unexpected network/persistence, populated/empty/error responsive views at 1440/1280/390. Native qualification and Owner usability acceptance are distinct. Actual WASM, real-data/scientific holdouts and release approval remain separate.

## 7. Six-Cycle review receipt — analysis

1. Intent: compared second transcript, prior answer, current brief; consolidated duplicate feedback rather than counting twice. Corrected superficial symptom framing to task-oriented interaction.
2. Alternatives: rejected copy-only, rewrite and mandatory setup wizard; retained unified shell and engine boundaries. Changed global search at candidate scope rather than hiding results.
3. Evidence: exact source reads of AppHeader, Home, root layout, search engine/provider/dialog/types, Settings workspace/information/index/presentation, semantic-index types/provider, local-model types, Writing QA workspace/controller, extraction reader, Turkish workspace, Enrichment, ExportWorkspace and BackupPanel; tree/branch/Actions metadata checked. No claim of exhaustive source audit.
4. Adversarial: separated UI language from input, absent picker from sample loader, optional diagnostic from required readiness, index aggregate from valid Lexicon scope, tab state preservation from stale authorization, and navigation removal from guard removal. Explicitly retained protected notation and data gates.
5. Feasibility: reused existing shared state and reader/controller APIs; no new dependencies or engine. Bounded file intake conditional on enforceable test scope; unknown runtime cause not patched speculatively. Focused blocks in companion plan.
6. Reconciliation: compared A–G against brief, distinguished proposals and evidence, preserved earlier design and native history. Illustrative conversation mockups are not implemented screens, no fictional product behavior. Publication is docs-only.

Superpowers Brainstorming and Receiving Code Review read/applied; Systematic Debugging used for source tracing and competing hypotheses, runtime reproduction remains pending; verification-before-completion governs publication. No separately named Six-Cycle skill in available inventory; cycles applied manually. No independent reviewer/subagent, native execution, live browser, Product Design Work or model inference performed. The Owner's explicit pre-approval replaces repetitive approval questions, not verification or safety boundaries.
