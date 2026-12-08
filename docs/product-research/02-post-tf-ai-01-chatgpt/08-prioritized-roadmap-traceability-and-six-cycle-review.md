# 08 — Prioritized roadmap, historical traceability, and six-cycle review

This report is a proposal ledger. It does not authorize implementation, real-data admission, provider use, or gate changes.

## 1. Master priority catalogue

| Priority | Item | Evidence / dependency | Future exit criteria |
|---|---|---|---|
| P0 integrity | TF2-CGPT-F-001 exact cross-collection recovery ownership | CONFIRMED-SOURCE; synthetic cross-collection regression and independent review required | Recovery never attributes another plan’s commit; exact batch/payload/operation identity is proven |
| P1 language | TF2-CGPT-F-002 Turkish advisory Phrasebank fold | CONFIRMED-SOURCE; locale-specific regression case | I/ı and İ/i follow language rules while exact mode remains distinct |
| P1 localization | TF2-CGPT-F-003 paired QA labels/ARIA/counts | CONFIRMED-SOURCE; browser and assistive-tech check required | All visible and accessible strings respect EN/TR locale |
| P1 evidence | Re-evaluate P0 timeout and Owner AI-01–20 against current state | P0 historical handoff; no live call in this research | Stub lifecycle evidence separates queue, request, response, cancellation, timeout and uncertain outcome |
| P2 continuity | TF2-CGPT-I-001 and N-002 session navigator | Conceptual proposal; user research required | Users return without repeated work; no accidental source retention |
| P2 data UX | TF2-CGPT-I-002 explain canonical vs staging | Source presence known; visual/runtime review missing | Curators understand destination, backup, evidence and authority before committing |
| P3 science | TF2-CGPT-N-001/003/004 | Rights, expert review, evaluation protocol | Dossier/relations improve traceability without overstating equivalence |
| Preserve | Current storage isolation, approval gates, exact matching priority | Source/contract evidence, not live qualification | Regression coverage retains all invariants |
| Defer | Large rewrite, cloud sync, external corpus integrations, auto-promotion | Risks and authorization unresolved | Reconsider only with user evidence, rights review and explicit Owner decision |

Qualitative priority is based on potential impact, confidence, and reversibility, not measured value or calendar duration.

## 2. Historical traceability

Historical sources were examined only after first-pass source observations. They are prior TermForge research and approved requirements, not the current Google AI Studio investigation. Earlier TF-RESEARCH-01 used baseline 1a141d8…; its evidence cannot be projected onto a679e7d….

### TF-RESEARCH-01 finding crosswalk

| Earlier finding | Current assessment at a679e7d… |
|---|---|
| F-01 stale-on-first-write extraction lockout / source-span retention | NOT VERIFIED in this pass; current workspace has revision/concurrency modules, but the precise old trigger was not traced end-to-end |
| F-02 protected Turkish expression morphology exclusion | NOT VERIFIED; Turkish path has changed and needs explicit fixture/source comparison |
| F-03 compound Turkish inflection gaps | NOT VERIFIED; versioned morphology has evolved; expert holdout still absent |
| F-04 paired QA exact-only false warnings | PARTIALLY ADDRESSED by opt-in morphology advisories; not established as resolved for default settings |
| F-05 Turkish-insensitive editorial matching | NOT VERIFIED against current comparator |
| F-06 all-sections scope / Markdown heading segmentation | NOT VERIFIED; source now includes explicit section handling, but old scenarios not rerun |
| F-07 random UUID expression cap splits bilingual pairs | NOT VERIFIED; current selection limits need exact function-level review |
| F-08 shared-symbol missing-language flags | NOT VERIFIED against current quality inspector and enrichment |
| F-09 Turkish phrasebank generic case-fold / substring nesting | PARTLY OPEN: Turkish-aware advisory fold issue reconfirmed; substring-nesting clause was not rechecked |
| F-10 host-locale inspector ordering / formula triggers | NOT VERIFIED in current module |
| F-11 missing metadata and irreversible curation operations | PARTLY SUPERSEDED by Canonical v2 metadata and lifecycle evolution; full delete/merge/revoke capability not audited |
| F-12 restore-empty trap | NOT VERIFIED against current restore/recovery UI and repository methods |
| F-13 import/enrichment provenance erasure | PARTLY SUPERSEDED by staging source receipts and G05 provenance-aware promotion; end-to-end canonical provenance not fully validated |
| F-14 Phrasebank edit/delete/persistence dead ends | NOT VERIFIED end-to-end; phrase/session modules have evolved |
| F-15 hidden routes and sibling translation search | PARTLY RESOLVED: all nine routes are in allowlist and home has six task hubs; concept-view sibling retrieval behavior not verified |

This table intentionally avoids claiming resolution from filenames, tests, or later documentation. Older REC-01–REC-16/IDEA recommendations need a deeper item-by-item source review; this partial pass does not certify them.

### Owner requirement and G04/G05 crosswalk

- **AI-01–AI-04:** Provider-neutral and SIWC source paths exist; account eligibility, entitlement, local/hosted availability and live reachability remain unverified.
- **AI-05–AI-12:** Discover and saved-lexicon review paths/components exist. Full selection, exact packet, field decisions and cross-page stability not exhaustively audited.
- **AI-13–AI-18:** Inbox, shared review, selected persistence and decision-memory advisory source exists; opt-in continuity and next-day “no repeated work” behavior not reproduced.
- **AI-19:** Route/home redesign evidence exists; full owner usability requirement not tested.
- **AI-20:** Exact-head CI success observed, but live synthetic and scientific acceptance are not established here.
- **ST-01–ST-04:** Staging collection, mapping and local reconciliation source/contracts exist; not browser-qualified by this stream.
- **ST-05–ST-06:** G05 AI review and promotion code/test artifacts exist at this baseline; recovery attribution risk F-001 remains; G05 contract status says QUEUED/NOT DISPATCHED, so source presence is not accepted qualification.
- **ST-07:** Bounded synthetic intake/quota contract exists; unrestricted rights-cleared intake is not authorized.

### SUG-01/SUG-02

Both target files already exist at the pinned source. SUG-01 asks for an existing management workspace; SUG-02 asks for an existing storage adapter. Disposition: EXISTING; do not recreate. Their existence is not runtime correctness. See report 06.

### P0 historical timeout

P0-PARTIAL-HANDOFF-2026-12-08 records a 17.9-second successful request and failures on 120 groups around 85 seconds and 2.3–2.5 minutes after timeout expansion, while explicitly stating root cause unresolved. Current live behavior was not observed. Retain as a high-priority validation question, not a confirmed current bug or a claimed resolution.

## 3. Alternative sequencing

**Sequence A — integrity-first (recommended):** prove recovery identity → regression tests and independent technical review → reconcile G05 documentation/status with exact source and CI → verify remaining AI/provider/Owner requirements → conduct controlled synthetic UX study → decide small workflow improvements → design scientific evaluation.

**Sequence B — UX-first, constrained:** conduct no-code route/task usability sessions → prototype labels and session continuity only → do not alter data or provider behavior → then integrity correction/qualification before wider use. This yields user evidence earlier but leaves an important source-traced integrity risk unresolved during research.

Sequence A is recommended because it addresses potential audit/provenance misattribution while retaining reversibility. Neither sequence has dates or authorization.

## 4. Six substantive research cycles

1. **Discover/frame:** fixed baseline to the pinned GitHub SHA/tree; mapped nine actual routes and 720-file inventory; separated public source from Studio’s unpublished workspace. Initial assumption: the route map would align with README; it did not (Settings omitted by “eight routes” statement).
2. **Investigate/semantics:** traced staging row identity → plan op IDs → canonical audit recovery. Hypothesis changed from “G05 recovery exists and may be complete” to “same-plan recovery exists, but operation presence alone does not prove collection/batch ownership.” Found a test coverage gap, not a live data-loss reproduction.
3. **Diverge/evidence:** considered fix-in-place, plan-scoped identity, fail-closed manual recovery, and preserving current code. For UX, compared current routes + continuity, selective convergence, and document-centered workflow. Rejected building duplicate collection/store because SUG targets already exist.
4. **Challenge/integrity:** adversarial case is two staging collections importing identical source/mapping and same row number, then diverging field edits. Rejected semantic-default search, AI auto-promotion and merged staging/canonical store because they weaken scientific distinction and auditability. Added Turkish I/İ and locale labels as concrete language counterexamples.
5. **Refine/delivery:** prioritized exact promotion attribution over visual consolidation; proposed synthetic acceptance conditions with commit/recovery state, audit provenance and unchanged target values. Separated CI status from UI, provider and scientific qualification. Kept workflow continuity as reversible navigation rather than a new canonical database.
6. **Synthesize/reconcile:** identified G05 source and tests present while G05 spec still says queued/not dispatched; treated as delivery-status/document drift, not qualification. Reconciled old findings conservatively and left unresolved those not re-traced. Final outcome moved from a possible “full audit” framing to an explicitly PARTIAL source/doc review due to uninspected files and absent runtime.

## 5. Review and boundary verification

Independent source perspectives covered bounded UX, language/NLP, provider/security, persistence/recovery, and test/architecture slices. They were source-only; no current Studio research output was inspected. The exact source tree exposes a finite denominator but this review did not inspect every file. No local product checkout was changed; the unrelated Lab checkout was left as found. The only publication path prepared for this stream is new Markdown under docs/product-research/02-post-tf-ai-01-chatgpt/. Exact commit diff and post-publication path verification are required before claiming publication complete.

### Unresolved coverage and continuation

A complete assignment still requires:
- source-level dispositions for every historical F/REC/IDEA and AI-01–20/ST-01–07 item;
- inspection of all first-party modules and all relevant callers, all tests and test-oracle design;
- complete Data Management/storage/backup/local-model/API key lifecycle review;
- verified runtime routes and synthetic workflows, if safe preview becomes available;
- visual/responsive/accessibility review;
- reproduce/deny the two-collection recovery scenario in isolated synthetic state;
- update the final status only after the final diff and all nine documents are checked.

No implementation has begun or is authorized.