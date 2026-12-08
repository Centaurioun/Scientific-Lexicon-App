# 06 — Existing capability improvements and consolidation

## Recommendation register

### TF2-CGPT-I-001 — Add document-centered continuity without merging authorities

**Problem:** Researchers move among document discovery, canonical terminology, review, Phrasebank and Writing QA. Source has navigation/session context, but no persistent product-level object explicitly links a research task across these jobs.

**Proposal:** Keep current routes and storage boundaries; introduce an optional session navigator that links source spans, candidate decisions, canonical concept IDs, chosen phrase rules and QA findings. Default to transient metadata; each retained element gets a clear persistence choice. Use jump links and freshness/staleness badges, not duplicated data.

**Alternatives:** Keep architecture and improve task return links; converge Discover/review screens; replace route model with document-first studio. Start with return-link prototype/user evaluation because it is more reversible.

**Risks:** Accidentally retaining manuscript text, stale cross-workspace pointers, overlong session state, confusing temporary and canonical decisions. Test interrupted sessions, reload, document switching and deletion. No measured benefit is claimed.

### TF2-CGPT-I-002 — Simplify Data Management entry and terminology

The source contains import/export/recovery, collection management, inspector and staging promotion in one destination. Improve entry labels and progressive disclosure: “Add directly to your trusted lexicon” versus “Review in a separate staging collection,” explain backup and provenance before commitment, and expose advanced digests/revisions on demand. Keep independent collection and canonical controls. Do not merge stores or replace explicit approval.

### TF2-CGPT-I-003 — Make advisory state explicit and portable across workspaces

Converge the visual semantics for exact match, proposed match, AI suggestion, human decision, stale item, partial coverage and cannot assess. Reuse design primitives; do not collapse separate scientific authorities. Test screen-reader announcements and localization before treating as finished.

### TF2-CGPT-I-004 — Improve language-aware retrieval and paired QA localization

Resolve F-002 and F-003 with language-specific normalization and locale catalog coverage. Retain exact lookup as default, report advisory matching visibly, and add a parity check for user-visible labels and accessible names.

## Owner-supplied suggestions

| Suggestion | Status at pinned source | Evidence | Recommended action |
|---|---|---|---|
| SUG-01: create StagingCollectionsWorkspace.tsx | EXISTING; improvement possible | File exists and contains collection management, mapping, persistence, reconciliation and inspector/promotion composition. Source imports staging store and promotion panel. | Do not recreate. Consider targeted responsibility split only if measured review/test cost supports it. |
| SUG-02: create staging-collections-store.ts | EXISTING | Adapter file exists; it contains strict allowlist/read-write validation, forbidden-key scan, quota checks and storage operations. | Do not recreate. Independently qualify RAM-only default, opt-in persistence, concurrency and recovery against G04 before real-data use. |

The two proposals were not treated as defects simply because they were supplied. The correct status is existing capability at this baseline, with runtime behavior not verified here.

## Preserve / simplify / merge / remove / replace

- **Preserve:** canonical vs staging boundary; exact explicit approval; opt-in retention; evidence/provenance distinction; deterministic exact matching and protected notation; truthful “advisory, no score” writing QA disclosures; locale-aware Turkish tokenization.
- **Simplify:** show task language first; progressive disclose internal operational details; reduce duplicate state explanations while retaining consent, backup, preview and authorization.
- **Merge selectively:** shared progress, selection and status patterns; never merge underlying stores or claims of authority.
- **Remove only after evidence:** redundant controls or repeated summary panels only if usability tests show no lost recovery/security affordance.
- **Replace:** no core architecture replacement is justified by this scoped review. If a document-centered alternative is explored, use a reversible prototype and retain canonical current source as authority.
- **No change:** provider flow and governance gates stay as implemented until live qualification is separately approved.

## Acceptance criteria for future slices

1. A novice can explain where their unsaved and saved work lives at each step.
2. A curator can review a 100–200 item selected slice and later identify unreviewed, stale, failed, unknown and complete fields without redoing successful work.
3. A staging collection’s displayed provenance maps to the exact source row and canonical operation.
4. An EN/TR user can navigate, hear and understand all visible QA labels in the chosen locale.
5. A user can abandon a proposed enhancement without losing original or canonical data.
6. No test or design implies external AI/corpus use, scientific correctness, or gate promotion absent separate evidence.