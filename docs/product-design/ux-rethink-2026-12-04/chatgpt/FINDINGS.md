# Source-based findings (preliminary)
Evidence IDs E-S01–25 correspond to C01–25 in CAPABILITY-CROSSWALK.csv; source links use pinned baseline https://github.com/Centaurioun/Scientific-Lexicon-App/blob/82493fa4368a8e35373e77250fecd33ad19ef986/. E-O01–05 are owner-reported observations in shared assignment, not images captured here. Severity is expert judgement, not observed user failure. Findings:

### UX01 — High — Find settings
Evidence: E-S01/E-S04; E-O01. Observation: Settings nested in studio/discover; header has no obvious direct destination. Acceptance: Add direct global Settings; every setup CTA deep-links to category; back returns to task.

### UX02 — High — Use semantic search
Evidence: E-O01/E-O05; E-S03/E-S04. Observation: Install, runtime, index coverage, actual query engine are different states. 0/0 vs 139 is an unresolved question, not a diagnosed bug. Acceptance: Show four independent statuses and actual engine per query; test 0/0 empty/nonempty, partial, stale, lexical fallback.

### UX03 — High — Review terms
Evidence: E-S13/E-O02–04. Observation: Missing-field packet terminology and synthetic review controls obscure objective and next action. Acceptance: Choose user task then scope/evidence; show explicit gated state and next eligible action; technical qualification advanced only.

### UX04 — High — Resolve duplicates
Evidence: E-S12/E-O02. Observation: Exact surface overlaps are not scientific equivalence. Acceptance: Side-by-side source, definition, language, homonym evidence; keep separate default; no automatic merge.

### UX05 — High — Review entire library
Evidence: E-O05/shared brief. Observation: No whole-library review entry; cannot infer existing adapter. Acceptance: Proposed separate contract and preview, bounded batches, diff, CAS, human approval; unavailable until authorized.

### UX06 — Medium — Discover recommendations
Evidence: E-S07–09. Observation: Top-N can be confused with eligibility or coverage. Acceptance: Display eligible, recommended, selected and reviewed counts separately; same cart across Reading/Research.

### UX07 — High — External AI
Evidence: E-S06/E-O01. Observation: Configured does not mean reachable or authorized. Acceptance: Show configured/unverified/authorized states; exact destination, payload and cost at point of transfer.

### UX08 — High — Recover data
Evidence: E-S21–23. Observation: Export, backup, import and recovery are distinct; combined atomic replacement unsupported. Acceptance: Separate tasks with scope preview, pre-backup and failure recovery; never show generalized intake as enabled.

### UX09 — Medium — Find writing tools
Evidence: E-S17–20. Observation: Writing QA, phrasebank and Turkish capabilities have multiple cross-links; unclear task hierarchy. Acceptance: Expose task launchers and stable workspace destinations; preserve document-session scope.

### UX10 — High — Accessible interaction
Evidence: E-S25; runtime unobserved. Observation: Dense nested settings may create focus/reflow issues; not verified. Acceptance: Test keyboard order, Escape/return focus, 390px reflow, 44px target, zoom 200%, errors announced.

### UX11 — Medium — Maintain context
Evidence: E-S02/E-S03. Observation: Global navigation must not lose unsaved edits or carry private manuscript bodies into search. Acceptance: Keep guarded navigation, safe document metadata, no accidental persistence.

### UX12 — Medium — Interpret quality
Evidence: E-O02/E-O03. Observation: Technical lexical/semantic labels may imply scientific validity. Acceptance: Label advisory method and provenance, not correctness; separate human approval from recommendation.

Unobserved: live runtime states, keyboard behavior, focus, actual model/embedding quality and installed runtime, narrow application rendering, multi-tab persistence, external authorization and actual import/restore. No gate changes.
